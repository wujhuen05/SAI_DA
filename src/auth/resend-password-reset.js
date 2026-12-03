const { createHash, randomBytes, randomUUID } = require('node:crypto');
const { requirePool } = require('../db/pool');
const { resendEmailConfig, sendResendResetEmail } = require('./resend-email');

const tokenDigest = (token) => createHash('sha256').update(token).digest();

async function requestResendPasswordReset(email, {
  pool = requirePool(),
  config = resendEmailConfig(),
  sendEmail = sendResendResetEmail,
  logError = (message) => console.error(message)
} = {}) {
  if (!config) return { status: 'disabled' };
  if (config.testMode && email.trim().toLowerCase() !== config.testEmail) return { status: 'ignored' };

  const client = await pool.connect();
  let token;
  let tokenHash;
  let recipient;
  let idempotencyKey;
  try {
    await client.query('BEGIN');
    const { rows: [user] } = await client.query(
      'SELECT id, email FROM users WHERE email = $1 FOR UPDATE', [email]
    );
    if (!user) {
      await client.query('COMMIT');
      return { status: 'ignored' };
    }
    if (config.testMode && user.email.trim().toLowerCase() !== config.testEmail) {
      await client.query('COMMIT');
      return { status: 'ignored' };
    }

    const recent = await client.query(`
      SELECT 1 FROM password_resets
      WHERE user_id = $1 AND requested_at > now() - interval '5 minutes'
      FOR UPDATE
    `, [user.id]);
    if (recent.rowCount) {
      await client.query('COMMIT');
      return { status: 'throttled' };
    }

    const quota = await client.query(`
      UPDATE resend_email_quota
      SET usage_day = (now() AT TIME ZONE 'UTC')::date,
          daily_attempts = CASE WHEN usage_day = (now() AT TIME ZONE 'UTC')::date THEN daily_attempts + 1 ELSE 1 END,
          usage_month = date_trunc('month', now() AT TIME ZONE 'UTC')::date,
          monthly_attempts = CASE
            WHEN usage_month = date_trunc('month', now() AT TIME ZONE 'UTC')::date THEN monthly_attempts + 1
            ELSE 1
          END,
          updated_at = now()
      WHERE id = true
        AND (usage_day <> (now() AT TIME ZONE 'UTC')::date OR daily_attempts < 100)
        AND (usage_month <> date_trunc('month', now() AT TIME ZONE 'UTC')::date OR monthly_attempts < 3000)
      RETURNING daily_attempts, monthly_attempts
    `);
    if (!quota.rowCount) {
      await client.query('COMMIT');
      return { status: 'limited' };
    }

    token = randomBytes(32).toString('base64url');
    tokenHash = tokenDigest(token);
    idempotencyKey = `password-reset-${randomUUID()}`;
    const queued = await client.query(`
      INSERT INTO password_resets (user_id, requested_at, token_hash, expires_at, delivery, status)
      VALUES ($1, now(), $2, now() + interval '30 minutes', 'resend', 'issued')
      ON CONFLICT (user_id) DO UPDATE
      SET requested_at = now(), token_hash = EXCLUDED.token_hash, expires_at = EXCLUDED.expires_at,
          delivery = 'resend', status = 'issued'
      WHERE password_resets.requested_at <= now() - interval '5 minutes'
      RETURNING user_id
    `, [user.id, tokenHash]);
    if (!queued.rowCount) {
      await client.query('ROLLBACK');
      return { status: 'throttled' };
    }
    recipient = user.email;
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }

  try {
    await sendEmail({ config, to: recipient, token, idempotencyKey });
    return { status: 'sent' };
  } catch {
    try {
      await pool.query(`
        UPDATE password_resets SET status = 'failed', token_hash = NULL, expires_at = NULL
        WHERE status = 'issued' AND token_hash = $1
      `, [tokenHash]);
    } catch {
      // Expiry still bounds the lifetime if the database is temporarily unavailable.
    }
    logError('Password reset email delivery failed.');
    return { status: 'failed' };
  }
}

module.exports = { requestResendPasswordReset };
