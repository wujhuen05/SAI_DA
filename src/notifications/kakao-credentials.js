const { createCipheriv, createDecipheriv, randomBytes } = require('node:crypto');
const { kakaoConfig, refreshKakaoTokens } = require('../auth/kakao');

function encryptionKey() {
  const configured = process.env.KAKAO_TOKEN_ENCRYPTION_KEY?.trim();
  if (!configured || !/^[A-Za-z0-9+/]{43}=$/.test(configured)) return null;
  const key = Buffer.from(configured, 'base64');
  return key.length === 32 ? key : null;
}

function hasTokenEncryptionKey() {
  return encryptionKey() !== null;
}

function encryptToken(token, userId) {
  if (typeof userId !== 'string' || !userId) throw new Error('KAKAO_TOKEN_USER_REQUIRED');
  const key = encryptionKey();
  if (!key) throw new Error('KAKAO_TOKEN_ENCRYPTION_KEY_REQUIRED');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(userId));
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map((part) => part.toString('base64')).join('.');
}

function decryptToken(encrypted, userId) {
  if (typeof userId !== 'string' || !userId) throw new Error('KAKAO_TOKEN_USER_REQUIRED');
  const key = encryptionKey();
  if (!key) throw new Error('KAKAO_TOKEN_ENCRYPTION_KEY_REQUIRED');
  const [encodedIv, encodedTag, encodedCiphertext] = encrypted?.split('.') || [];
  if (!encodedIv || !encodedTag || !encodedCiphertext) throw new Error('KAKAO_TOKEN_CIPHERTEXT_INVALID');
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(encodedIv, 'base64'));
    decipher.setAAD(Buffer.from(userId));
    decipher.setAuthTag(Buffer.from(encodedTag, 'base64'));
    return Buffer.concat([
      decipher.update(Buffer.from(encodedCiphertext, 'base64')),
      decipher.final()
    ]).toString('utf8');
  } catch {
    throw new Error('KAKAO_TOKEN_DECRYPT_FAILED');
  }
}

function tokenExpiry(seconds) {
  return Number.isFinite(Number(seconds)) && Number(seconds) > 0
    ? new Date(Date.now() + Number(seconds) * 1000)
    : null;
}

async function storeKakaoMessageCredentials(pool, userId, token, scopes) {
  if (!hasTokenEncryptionKey()) throw new Error('KAKAO_TOKEN_ENCRYPTION_KEY_REQUIRED');
  if (!Array.isArray(scopes) || !scopes.includes('talk_message')) {
    throw new Error('KAKAO_MESSAGE_CONSENT_REQUIRED');
  }
  if (typeof token.access_token !== 'string' || !token.access_token) {
    throw new Error('KAKAO_TOKEN_REQUIRED');
  }

  await pool.query(`
    INSERT INTO kakao_message_credentials(
      user_id,access_token_encrypted,refresh_token_encrypted,access_expires_at,
      refresh_expires_at,granted_scopes,consent_granted_at,revoked_at,updated_at
    ) VALUES($1,$2,$3,$4,$5,$6,now(),NULL,now())
    ON CONFLICT(user_id) DO UPDATE SET
      access_token_encrypted=EXCLUDED.access_token_encrypted,
      refresh_token_encrypted=coalesce(EXCLUDED.refresh_token_encrypted,kakao_message_credentials.refresh_token_encrypted),
      access_expires_at=EXCLUDED.access_expires_at,
      refresh_expires_at=coalesce(EXCLUDED.refresh_expires_at,kakao_message_credentials.refresh_expires_at),
      granted_scopes=EXCLUDED.granted_scopes,consent_granted_at=now(),revoked_at=NULL,updated_at=now()
  `, [
    userId,
    encryptToken(token.access_token, userId),
    typeof token.refresh_token === 'string' && token.refresh_token ? encryptToken(token.refresh_token, userId) : null,
    tokenExpiry(token.expires_in),
    tokenExpiry(token.refresh_token_expires_in),
    scopes
  ]);
}

async function getValidKakaoAccessToken(pool, userId, {
  refreshTokens = refreshKakaoTokens,
  getConfig = kakaoConfig
} = {}) {
  if (!hasTokenEncryptionKey()) throw new Error('KAKAO_TOKEN_ENCRYPTION_KEY_REQUIRED');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(`
      SELECT access_token_encrypted,refresh_token_encrypted,access_expires_at,refresh_expires_at,
        granted_scopes,revoked_at
      FROM kakao_message_credentials WHERE user_id=$1 FOR UPDATE
    `, [userId]);
    const credentials = result.rows[0];
    if (!credentials || credentials.revoked_at || !credentials.granted_scopes.includes('talk_message')) {
      throw new Error('KAKAO_MESSAGE_CONSENT_REQUIRED');
    }
    if (credentials.access_token_encrypted && new Date(credentials.access_expires_at) > new Date(Date.now() + 60_000)) {
      const accessToken = decryptToken(credentials.access_token_encrypted, userId);
      await client.query('COMMIT');
      return accessToken;
    }
    if (!credentials.refresh_token_encrypted
        || !credentials.refresh_expires_at
        || new Date(credentials.refresh_expires_at) <= new Date()) {
      throw new Error('KAKAO_REFRESH_TOKEN_EXPIRED');
    }

    const config = getConfig();
    if (!config) throw new Error('KAKAO_NOT_CONFIGURED');
    const refreshToken = decryptToken(credentials.refresh_token_encrypted, userId);
    let refreshed;
    try {
      refreshed = await refreshTokens(refreshToken, config);
    } catch (error) {
      if (error.code !== 'KAKAO_REFRESH_TOKEN_INVALID') throw new Error('KAKAO_TOKEN_REFRESH_FAILED');
      await client.query(`UPDATE kakao_message_credentials SET access_token_encrypted=NULL,
        refresh_token_encrypted=NULL,access_expires_at=NULL,refresh_expires_at=NULL,updated_at=now()
        WHERE user_id=$1`, [userId]);
      await client.query('COMMIT');
      throw new Error('KAKAO_TOKEN_REFRESH_FAILED');
    }

    const encryptedAccessToken = encryptToken(refreshed.access_token, userId);
    const encryptedRefreshToken = typeof refreshed.refresh_token === 'string' && refreshed.refresh_token
      ? encryptToken(refreshed.refresh_token, userId)
      : credentials.refresh_token_encrypted;
    const refreshExpiry = tokenExpiry(refreshed.refresh_token_expires_in);
    await client.query(`UPDATE kakao_message_credentials SET access_token_encrypted=$2,
      refresh_token_encrypted=$3,access_expires_at=$4,
      refresh_expires_at=coalesce($5,refresh_expires_at),updated_at=now() WHERE user_id=$1`, [
      userId,
      encryptedAccessToken,
      encryptedRefreshToken,
      tokenExpiry(refreshed.expires_in),
      refreshExpiry
    ]);
    await client.query('COMMIT');
    return refreshed.access_token;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // The refresh error path may already have committed the invalidated token state.
    }
    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  hasTokenEncryptionKey,
  encryptToken,
  decryptToken,
  storeKakaoMessageCredentials,
  getValidKakaoAccessToken
};
