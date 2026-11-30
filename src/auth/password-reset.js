const { createHash, randomBytes } = require('node:crypto');
const { requirePool } = require('../db/pool');
const { hashPassword } = require('./password');

const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const digest = (token) => createHash('sha256').update(token).digest();

async function queueReset(email, delivery) {
  await requirePool().query(`
    INSERT INTO password_resets (user_id, delivery)
    SELECT id, $2 FROM users WHERE email = $1
      AND ($2 = 'smtp' OR email LIKE '%.test')
    ON CONFLICT (user_id) DO UPDATE
      SET requested_at = now(), delivery = EXCLUDED.delivery, status = 'pending', token_hash = NULL, expires_at = NULL
      WHERE password_resets.requested_at <= now() - interval '5 minutes'
  `, [email, delivery]);
}

async function issueNextReset(delivery) {
  const token = randomBytes(32).toString('base64url');
  const tokenHash = digest(token);
  const { rows: [job] } = await requirePool().query(`
    WITH next_reset AS (
      SELECT user_id FROM password_resets
      WHERE status = 'pending' AND delivery = $2
        AND requested_at > now() - interval '30 minutes'
      ORDER BY requested_at LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    UPDATE password_resets r
    SET token_hash = $1, expires_at = now() + interval '30 minutes', status = 'issued'
    FROM next_reset JOIN users u ON u.id = next_reset.user_id
    WHERE r.user_id = next_reset.user_id
      AND r.requested_at > now() - interval '30 minutes'
    RETURNING u.email
  `, [tokenHash, delivery]);
  return job && { email: job.email, token, tokenHash };
}

async function discardExpiredRequests(delivery) {
  await requirePool().query(`
    UPDATE password_resets SET status = 'failed', token_hash = NULL, expires_at = NULL
    WHERE delivery = $1 AND ((status = 'pending' AND requested_at <= now() - interval '30 minutes')
       OR (status = 'issued' AND expires_at <= now()))
  `, [delivery]);
}

async function discardIssuedToken(tokenHash) {
  await requirePool().query(`
    UPDATE password_resets SET status = 'failed', token_hash = NULL, expires_at = NULL
    WHERE status = 'issued' AND token_hash = $1
  `, [tokenHash]);
}

async function resetPassword(token, password) {
  if (typeof token !== 'string' || !tokenPattern.test(token)) return false;
  const tokenHash = digest(token);
  const pool = requirePool();
  const match = await pool.query(`
    SELECT 1 FROM password_resets WHERE token_hash = $1 AND status = 'issued' AND expires_at > now()
  `, [tokenHash]);
  if (!match.rowCount) return false;

  const newHash = await hashPassword(password);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [locked] } = await client.query(
      'SELECT user_id FROM password_resets WHERE token_hash = $1 FOR UPDATE', [tokenHash]);
    const consumed = locked && await client.query(`
      UPDATE password_resets SET status = 'used', token_hash = NULL, expires_at = NULL
      WHERE user_id = $1 AND status = 'issued' AND expires_at > clock_timestamp()
    `, [locked.user_id]);
    if (consumed?.rowCount) {
      await client.query('UPDATE users SET password_hash = $1 WHERE id = $2', [newHash, locked.user_id]);
      await client.query('DELETE FROM sessions WHERE user_id = $1', [locked.user_id]);
    }
    await client.query('COMMIT');
    return Boolean(consumed?.rowCount);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { queueReset, issueNextReset, discardExpiredRequests, discardIssuedToken, resetPassword };
