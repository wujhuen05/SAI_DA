const { Router } = require('express');
const argon2 = require('argon2');
const rateLimit = require('express-rate-limit');
const { randomBytes, timingSafeEqual } = require('node:crypto');
const { validPassword, hashPassword } = require('../auth/password');
const {
  kakaoConfig,
  KAKAO_DEFAULT_DISPLAY_NAME,
  createAuthorizationRequest,
  exchangeAuthorizationTokens,
  exchangeAuthorizationCode,
  getKakaoScopes,
  getKakaoUser,
  newOAuthCredentials
} = require('../auth/kakao');
const {
  hasTokenEncryptionKey,
  storeKakaoMessageCredentials,
  getValidKakaoAccessToken
} = require('../notifications/kakao-credentials');
const { queueReset, resetPassword } = require('../auth/password-reset');
const { resetDeliveryConfig } = require('../auth/reset-delivery');
const { resendEmailConfig } = require('../auth/resend-email');
const { requestResendPasswordReset } = require('../auth/resend-password-reset');
const { waitUntil } = require('@vercel/functions');
const { requirePool } = require('../db/pool');
const { requireAuthSetup, requireAuth, handleDatabaseError } = require('../middleware/auth');

const router = Router();
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validString(value, maximum) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maximum;
}

function startSession(request, userId, newAccount = false) {
  return new Promise((resolve, reject) => {
    request.session.regenerate((error) => {
      if (error) return reject(error);
      request.session.userId = userId;
      if (newAccount) request.session.newAccount = true;
      request.session.save((saveError) => saveError ? reject(saveError) : resolve());
    });
  });
}

function clearSessionCookie(response) {
  response.clearCookie('saida.sid', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL),
    path: '/'
  });
}

function saveSession(request) {
  return new Promise((resolve, reject) => {
    request.session.save((error) => error ? reject(error) : resolve());
  });
}

function frontendRedirect(response, path, query = {}) {
  const fallbackOrigin = process.env.VERCEL ? 'https://sai-da.vercel.app' : 'http://localhost:3000';
  const appOrigin = process.env.APP_ORIGIN || fallbackOrigin;
  let target;
  try {
    target = new URL(path, appOrigin);
  } catch {
    target = new URL(path, fallbackOrigin);
  }
  for (const [key, value] of Object.entries(query)) target.searchParams.set(key, value);
  response.redirect(303, target.toString());
}

function sameState(expected, received) {
  if (typeof expected !== 'string' || typeof received !== 'string') return false;
  const expectedBytes = Buffer.from(expected);
  const receivedBytes = Buffer.from(received);
  return expectedBytes.length === receivedBytes.length && timingSafeEqual(expectedBytes, receivedBytes);
}

async function linkKakaoIdentity(userId, providerUserId) {
  const client = await requirePool().connect();
  try {
    await client.query('BEGIN');
    const existing = await client.query(
      "SELECT user_id FROM user_identities WHERE provider = 'kakao' AND provider_user_id = $1",
      [providerUserId]
    );
    if (existing.rowCount) {
      await client.query('COMMIT');
      return existing.rows[0].user_id === userId ? 'already_linked' : 'already_used';
    }
    await client.query(
      "INSERT INTO user_identities (provider, provider_user_id, user_id) VALUES ('kakao', $1, $2)",
      [providerUserId, userId]
    );
    await client.query('COMMIT');
    return 'linked';
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.code === '23505') return 'already_used';
    throw error;
  } finally {
    client.release();
  }
}

async function findKakaoAccount(providerUserId) {
  const result = await requirePool().query(
    "SELECT user_id FROM user_identities WHERE provider = 'kakao' AND provider_user_id = $1",
    [providerUserId]
  );
  return result.rows[0]?.user_id || null;
}

async function findEmailAccount(email) {
  const result = await requirePool().query('SELECT 1 FROM users WHERE email = $1', [email]);
  return result.rowCount > 0;
}

async function createKakaoAccount(providerUserId, displayName) {
  const client = await requirePool().connect();
  try {
    await client.query('BEGIN');
    const existing = await client.query(
      "SELECT user_id FROM user_identities WHERE provider = 'kakao' AND provider_user_id = $1",
      [providerUserId]
    );
    if (existing.rowCount) {
      await client.query('COMMIT');
      return { userId: existing.rows[0].user_id, created: false };
    }

    const internalEmail = `kakao+${providerUserId}@identity.saida.invalid`;
    const passwordHash = await argon2.hash(randomBytes(48).toString('base64url'));
    const created = await client.query(
      'INSERT INTO users (email, display_name, password_hash) VALUES ($1, $2, $3) RETURNING id',
      [internalEmail, displayName, passwordHash]
    );
    const userId = created.rows[0].id;
    await client.query(
      "INSERT INTO user_identities (provider, provider_user_id, user_id) VALUES ('kakao', $1, $2)",
      [providerUserId, userId]
    );
    await client.query('COMMIT');
    return { userId, created: true };
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.code === '23505') {
      const existingUserId = await findKakaoAccount(providerUserId);
      if (existingUserId) return { userId: existingUserId, created: false };
    }
    throw error;
  } finally {
    client.release();
  }
}

router.use(requireAuthSetup);

async function startKakaoOAuth(request, response, intent) {
  response.set('Cache-Control', 'no-store');
  const config = kakaoConfig();
  if (!config) {
    return response.status(503).json({
      error: 'KAKAO_NOT_CONFIGURED', message: '카카오 로그인 환경변수 설정이 필요합니다.'
    });
  }
  if (!request.session) {
    return response.status(503).json({ error: 'SESSION_UNAVAILABLE', message: '로그인 세션을 사용할 수 없습니다.' });
  }
  if (intent === 'message-consent' && !hasTokenEncryptionKey()) {
    return response.status(503).json({
      error: 'KAKAO_TOKEN_ENCRYPTION_NOT_CONFIGURED',
      message: '카카오 알림 토큰 암호화 설정이 필요합니다.'
    });
  }

  try {
    const schema = await requirePool().query(
      "SELECT to_regclass('public.user_identities') IS NOT NULL AS available"
    );
    if (!schema.rows[0].available) {
      return response.status(503).json({
        error: 'KAKAO_MIGRATION_REQUIRED', message: '카카오 계정 연결을 위한 DB 마이그레이션이 필요합니다.'
      });
    }
    let expectedProviderUserId = null;
    if (intent === 'nickname') {
      const eligible = await requirePool().query(
        `SELECT i.provider_user_id FROM user_identities i JOIN users u ON u.id=i.user_id
         WHERE i.provider='kakao' AND u.id=$1 AND u.display_name=$2`,
        [request.session.userId, KAKAO_DEFAULT_DISPLAY_NAME]
      );
      if (!eligible.rowCount) {
        return response.status(409).json({
          error: 'KAKAO_NICKNAME_UNAVAILABLE', message: '카카오 계정이 연결된 기본 표시 이름만 이 메뉴에서 변경할 수 있습니다.'
        });
      }
      expectedProviderUserId = eligible.rows[0].provider_user_id;
    }
    if (intent === 'message-consent') {
      const identity = await requirePool().query(
        "SELECT provider_user_id FROM user_identities WHERE provider='kakao' AND user_id=$1",
        [request.session.userId]
      );
      if (!identity.rowCount) {
        return response.status(409).json({
          error: 'KAKAO_ACCOUNT_NOT_LINKED',
          message: '먼저 카카오 계정을 사이:다 계정에 연결해 주세요.'
        });
      }
      expectedProviderUserId = identity.rows[0].provider_user_id;
    }
    const { state, verifier } = newOAuthCredentials();
    request.session.kakaoOAuth = {
      state,
      verifier,
      intent,
      userId: ['link', 'message-consent', 'nickname'].includes(intent) ? request.session.userId : null,
      expectedProviderUserId,
      createdAt: Date.now()
    };
    await saveSession(request);
    response.json({ authorizationUrl: createAuthorizationRequest({
      ...config,
      state,
      verifier,
      scope: { 'message-consent': 'talk_message', nickname: 'profile_nickname' }[intent]
    }) });
  } catch {
    response.status(503).json({ error: 'KAKAO_UNAVAILABLE', message: '카카오 로그인을 시작할 수 없습니다.' });
  }
}

router.post('/kakao', async (request, response) => startKakaoOAuth(request, response, 'login'));
router.post('/kakao/link', requireAuth, async (request, response) => startKakaoOAuth(request, response, 'link'));
router.post('/kakao/nickname', requireAuth, async (request, response) => startKakaoOAuth(request, response, 'nickname'));
router.post('/kakao/message-consent', requireAuth, async (request, response) =>
  startKakaoOAuth(request, response, 'message-consent'));

router.delete('/kakao/link', requireAuth, async (request, response) => {
  const userId = request.session.userId;
  try {
    const account = await requirePool().query('SELECT email FROM users WHERE id=$1', [userId]);
    if (!account.rowCount) return response.status(404).json({ error: 'ACCOUNT_NOT_FOUND', message: '계정을 찾을 수 없습니다.' });
    if (account.rows[0].email.startsWith('kakao+') && account.rows[0].email.endsWith('@identity.saida.invalid')) {
      return response.status(409).json({
        error: 'ALTERNATE_LOGIN_REQUIRED',
        message: '이 계정은 카카오 로그인만 사용합니다. 이메일 로그인 수단을 먼저 준비한 뒤 연결을 해제해 주세요.'
      });
    }
    const identity = await requirePool().query(
      "SELECT 1 FROM user_identities WHERE user_id=$1 AND provider='kakao'", [userId]
    );
    if (!identity.rowCount) return response.status(404).json({ error: 'KAKAO_ACCOUNT_NOT_LINKED', message: '연결된 카카오 계정이 없습니다.' });

    let providerConsentRevoked = false;
    const stored = await requirePool().query('SELECT 1 FROM kakao_message_credentials WHERE user_id=$1', [userId]);
    if (stored.rowCount) {
      try {
        const accessToken = await getValidKakaoAccessToken(requirePool(), userId);
        const scopes = await getKakaoScopes(accessToken);
        if (scopes.some((scope) => scope.id === 'talk_message' && scope.agreed && scope.revocable)) {
          await revokeKakaoScopes(accessToken, ['talk_message']);
          providerConsentRevoked = true;
        }
      } catch {
        providerConsentRevoked = false;
      }
    }

    const client = await requirePool().connect();
    try {
      await client.query('BEGIN');
      await client.query("DELETE FROM user_identities WHERE user_id=$1 AND provider='kakao'", [userId]);
      await client.query('DELETE FROM kakao_message_credentials WHERE user_id=$1', [userId]);
      await client.query(`UPDATE kakao_notification_preferences SET notifications_enabled=false,
        assignment_enabled=false,deadline_enabled=false,project_enabled=false,letter_enabled=false,updated_at=now()
        WHERE user_id=$1`, [userId]);
      await client.query(`UPDATE kakao_notification_outbox SET status='cancelled',
        reason_code='message_consent_required',updated_at=now()
        WHERE user_id=$1 AND status IN ('candidate','blocked')`, [userId]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    response.json({ accountUnlinked: true, providerConsentRevoked, projectDataPreserved: true });
  } catch (error) {
    handleDatabaseError(error, response);
  }
});

router.get('/kakao/callback', async (request, response) => {
  response.set('Cache-Control', 'no-store');
  response.set('Referrer-Policy', 'no-referrer');
  const attempt = request.session?.kakaoOAuth;
  const isMessageConsent = attempt?.intent === 'message-consent';
  const isNickname = attempt?.intent === 'nickname';
  const returnPath = isMessageConsent || isNickname ? '/app/settings' : attempt?.intent === 'link' ? '/app/home' : '/login';
  const redirectError = (code) => frontendRedirect(response, returnPath, {
    [isMessageConsent ? 'kakaoMessageError' : isNickname ? 'kakaoNicknameError' : 'kakaoError']: code
  });
  if (!attempt || Date.now() - attempt.createdAt > 10 * 60 * 1000
      || !sameState(attempt.state, request.query.state)) {
    return redirectError('invalid_state');
  }

  delete request.session.kakaoOAuth;
  try {
    await saveSession(request);
  } catch {
    return redirectError('unavailable');
  }

  if (request.query.error) {
    return redirectError(isNickname && request.query.error !== 'access_denied' ? 'unavailable' : 'cancelled');
  }
  const code = request.query.code;
  const config = kakaoConfig();
  if (typeof code !== 'string' || code.length > 4096 || !config) {
    return redirectError('unavailable');
  }

  try {
    if (isMessageConsent) {
      if (!request.session?.userId || request.session.userId !== attempt.userId) {
        return frontendRedirect(response, '/login', { kakaoMessageError: 'login_required' });
      }
      const token = await exchangeAuthorizationTokens({ code, verifier: attempt.verifier, config });
      const kakaoUser = await getKakaoUser(token.access_token);
      if (kakaoUser.providerUserId !== attempt.expectedProviderUserId) {
        return redirectError('account_mismatch');
      }
      const currentIdentity = await requirePool().query(
        "SELECT provider_user_id FROM user_identities WHERE provider='kakao' AND user_id=$1",
        [attempt.userId]
      );
      if (currentIdentity.rows[0]?.provider_user_id !== attempt.expectedProviderUserId) {
        return redirectError('account_mismatch');
      }
      const scopes = await getKakaoScopes(token.access_token);
      const grantedScopes = scopes
        .filter((scope) => scope?.agreed === true)
        .map((scope) => scope.id)
        .filter((scope) => typeof scope === 'string');
      if (!grantedScopes.includes('talk_message')) return redirectError('consent_missing');
      await storeKakaoMessageCredentials(requirePool(), attempt.userId, token, grantedScopes);
      return frontendRedirect(response, '/app/settings', { kakaoMessage: 'connected' });
    }

    if (isNickname && (!request.session.userId || request.session.userId !== attempt.userId)) {
      return redirectError('login_required');
    }
    const accessToken = await exchangeAuthorizationCode({ code, verifier: attempt.verifier, config });
    const kakaoUser = await getKakaoUser(accessToken);
    if (isNickname) {
      if (kakaoUser.providerUserId !== attempt.expectedProviderUserId) return redirectError('account_mismatch');
      if (!kakaoUser.nickname) return redirectError('nickname_missing');

      const updated = await requirePool().query(
        `UPDATE users u SET display_name=$1 FROM user_identities i
         WHERE u.id=$2 AND u.display_name=$3 AND i.user_id=u.id
           AND i.provider='kakao' AND i.provider_user_id=$4`,
        [kakaoUser.nickname, attempt.userId, KAKAO_DEFAULT_DISPLAY_NAME, attempt.expectedProviderUserId]
      );
      return updated.rowCount
        ? frontendRedirect(response, returnPath, { kakaoNickname: 'updated' })
        : redirectError('profile_changed');
    }
    if (attempt.intent === 'link') {
      if (!request.session?.userId || request.session.userId !== attempt.userId) {
        return frontendRedirect(response, '/login', { kakaoError: 'link_login_required' });
      }
      const result = await linkKakaoIdentity(attempt.userId, kakaoUser.providerUserId);
      if (result === 'already_used') {
        return frontendRedirect(response, '/app/home', { kakaoError: 'account_in_use' });
      }
      return frontendRedirect(response, '/app/home', { kakaoLinked: '1' });
    }

    const linkedUserId = await findKakaoAccount(kakaoUser.providerUserId);
    if (!linkedUserId && kakaoUser.email && await findEmailAccount(kakaoUser.email)) {
      return frontendRedirect(response, '/login', { kakaoError: 'email_exists' });
    }
    const { userId, created } = linkedUserId ? { userId: linkedUserId, created: false } : await createKakaoAccount(
      kakaoUser.providerUserId, kakaoUser.nickname ?? KAKAO_DEFAULT_DISPLAY_NAME
    );
    await startSession(request, userId, created);
    frontendRedirect(response, '/app/home', { kakaoLogin: '1' });
  } catch (error) {
    if (isNickname) return redirectError('unavailable');
    if (isMessageConsent) {
      if (error.code === '42P01' || error.code === '42703') return redirectError('migration_required');
      if (error.code === 'KAKAO_TOKEN_ENCRYPTION_KEY_REQUIRED') return redirectError('encryption_not_configured');
      return redirectError('unavailable');
    }
    if (error.code === '42P01' || error.code === '42703') {
      return frontendRedirect(response, returnPath, { kakaoError: 'migration_required' });
    }
    handleDatabaseError(error, response);
  }
});

router.post('/register', async (request, response) => {
  const { displayName, email, password } = request.body || {};
  if (!validString(displayName, 80) || !validString(email, 254) || !emailPattern.test(email.trim())) {
    return response.status(400).json({ error: 'INVALID_INPUT', message: '이름과 유효한 이메일을 입력해 주세요.' });
  }
  if (!validPassword(password)) {
    return response.status(400).json({ error: 'INVALID_PASSWORD', message: '비밀번호는 12자 이상 128자 이하로 입력해 주세요.' });
  }

  const normalizedEmail = email.trim().toLowerCase();
  try {
    const passwordHash = await hashPassword(password);
    const result = await requirePool().query(
      'INSERT INTO users (email, display_name, password_hash) VALUES ($1, $2, $3) RETURNING id, email, display_name',
      [normalizedEmail, displayName.trim(), passwordHash]
    );
    const user = result.rows[0];
    await startSession(request, user.id, true);
    response.status(201).json({ user: { id: user.id, email: user.email, displayName: user.display_name, newAccount: true } });
  } catch (error) {
    if (error.code === '23505') {
      return response.status(409).json({ error: 'EMAIL_IN_USE', message: '이미 가입된 이메일입니다.' });
    }
    handleDatabaseError(error, response);
  }
});

router.post('/login', async (request, response) => {
  const { email, password } = request.body || {};
  if (!validString(email, 254) || !emailPattern.test(email.trim()) || typeof password !== 'string' || password.length > 128) {
    return response.status(400).json({ error: 'INVALID_INPUT', message: '이메일과 비밀번호를 확인해 주세요.' });
  }

  try {
    const result = await requirePool().query(
      'SELECT id, email, display_name, password_hash FROM users WHERE email = $1',
      [email.trim().toLowerCase()]
    );
    const user = result.rows[0];
    if (!user || !(await argon2.verify(user.password_hash, password))) {
      return response.status(401).json({ error: 'INVALID_CREDENTIALS', message: '이메일 또는 비밀번호가 올바르지 않습니다.' });
    }
    await startSession(request, user.id);
    // If a password reset committed while the old password was being verified,
    // the newly saved session may have missed the reset's session deletion.
    const current = await requirePool().query('SELECT 1 FROM users WHERE id = $1 AND password_hash = $2',
      [user.id, user.password_hash]);
    if (!current.rowCount) {
      return request.session.destroy(() => response.status(401).json({
        error: 'INVALID_CREDENTIALS', message: '이메일 또는 비밀번호가 올바르지 않습니다.'
      }));
    }
    response.json({ user: { id: user.id, email: user.email, displayName: user.display_name } });
  } catch (error) {
    handleDatabaseError(error, response);
  }
});

function resetLimiter(limit) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'TOO_MANY_ATTEMPTS', message: '요청이 많습니다. 잠시 후 다시 시도해 주세요.' }
  });
}

router.post('/password-reset/request', resetLimiter(5), async (request, response) => {
  response.set('Cache-Control', 'no-store');
  const { email } = request.body || {};
  if (!validString(email, 254) || !emailPattern.test(email.trim())) {
    return response.status(400).json({ error: 'INVALID_EMAIL', message: '가입 이메일 형식을 확인해 주세요.' });
  }
  if (process.env.RESEND_ENABLED === 'true') {
    const config = resendEmailConfig();
    if (!config) {
      return response.status(503).json({
        error: 'RESET_DELIVERY_UNAVAILABLE', message: '비밀번호 재설정 메일 발송이 아직 설정되지 않았습니다.'
      });
    }
    try {
      // Always return the same public response for unknown accounts, throttles, quota limits, and provider failures.
      const task = requestResendPasswordReset(email.trim().toLowerCase(), { config }).catch(() => {
        console.error('Password reset request could not be processed.');
      });
      if (process.env.VERCEL) waitUntil(task);
      else await task;
      return response.status(202).json({ delivery: 'resend' });
    } catch (error) {
      return handleDatabaseError(error, response);
    }
  }

  const delivery = resetDeliveryConfig();
  if (!delivery) {
    return response.status(503).json({
      error: 'RESET_DELIVERY_UNAVAILABLE', message: '비밀번호 재설정 메일 발송이 아직 설정되지 않았습니다.'
    });
  }
  try {
    await queueReset(email.trim().toLowerCase(), delivery.mode);
    response.status(202).json({ delivery: delivery.mode });
  } catch (error) {
    handleDatabaseError(error, response);
  }
});

router.post('/password-reset/confirm', resetLimiter(10), async (request, response) => {
  response.set('Cache-Control', 'no-store');
  const { token, password } = request.body || {};
  if (!validPassword(password)) {
    return response.status(400).json({ error: 'INVALID_PASSWORD', message: '비밀번호는 12자 이상 128자 이하여야 합니다.' });
  }
  try {
    if (!(await resetPassword(token, password))) {
      return response.status(400).json({
        error: 'INVALID_RESET_TOKEN', message: '링크가 만료되었거나 사용할 수 없습니다. 재설정을 다시 요청해 주세요.'
      });
    }
    request.session = null;
    clearSessionCookie(response);
    response.status(204).end();
  } catch (error) {
    handleDatabaseError(error, response);
  }
});

router.post('/logout', async (request, response) => {
  if (!request.session) return response.status(503).json({ error: 'SESSION_UNAVAILABLE', message: '세션 저장소 설정이 필요합니다.' });
  request.session.destroy((error) => {
    if (error) return handleDatabaseError(error, response);
    clearSessionCookie(response);
    response.status(204).end();
  });
});

router.patch('/me', requireAuth, async (request, response) => {
  response.set('Cache-Control', 'no-store');
  const body = request.body;
  const raw = body?.displayName;
  const displayName = typeof raw === 'string' ? raw.trim().normalize('NFC') : '';
  if (!body || Object.keys(body).length !== 1 || Array.from(displayName).length > 80
    || !/[\p{L}\p{N}\p{P}\p{S}]/u.test(displayName)
    || /[<>\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Bidi_Control}]|(?![\u200c\u200d])\p{Cf}/u.test(raw)) {
    return response.status(400).json({
      error: 'INVALID_DISPLAY_NAME',
      message: '표시 이름을 1~80자로 입력해 주세요. 꺾쇠, 줄바꿈, 보이지 않는 제어 문자는 사용할 수 없습니다.'
    });
  }

  try {
    const { rows: [user] } = await requirePool().query(
      'UPDATE users SET display_name=$1 WHERE id=$2 RETURNING id,display_name',
      [displayName, request.session.userId]
    );
    if (!user) return response.status(401).json({ error: 'AUTHENTICATION_REQUIRED', message: '다시 로그인해 주세요.' });
    return response.json({ user: { id: user.id, displayName: user.display_name } });
  } catch (error) {
    return handleDatabaseError(error, response);
  }
});

router.get('/me', requireAuth, async (request, response) => {
  try {
    const identitiesTable = await requirePool().query(
      "SELECT to_regclass('public.user_identities') IS NOT NULL AS available"
    );
    const kakaoIdentityAvailable = identitiesTable.rows[0].available;
    const result = await requirePool().query(
      kakaoIdentityAvailable
        ? `SELECT u.id,
            CASE WHEN u.email LIKE 'kakao+%@identity.saida.invalid' THEN NULL ELSE u.email END AS email,
            u.display_name,
            EXISTS (SELECT 1 FROM user_identities i WHERE i.user_id = u.id AND i.provider = 'kakao') AS kakao_linked
           FROM users u WHERE u.id = $1`
        : 'SELECT id, email, display_name, false AS kakao_linked FROM users WHERE id = $1',
      [request.session.userId]
    );
    if (!result.rowCount) {
      return request.session.destroy(() => response.status(401).json({ error: 'AUTHENTICATION_REQUIRED', message: '로그인이 필요합니다.' }));
    }
    const user = result.rows[0];
    response.json({
      user: {
        id: user.id,
        email: user.email,
        displayName: user.display_name,
        kakaoLinked: user.kakao_linked,
        newAccount: request.session.newAccount === true
      }
    });
  } catch (error) {
    handleDatabaseError(error, response);
  }
});

module.exports = router;
