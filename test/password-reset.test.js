const assert = require('node:assert/strict');
const { createHash, randomBytes, randomUUID } = require('node:crypto');
const test = require('node:test');
const request = require('supertest');
const app = require('../src/app');
const { pool } = require('../src/db/pool');
const { getSetupStatus } = require('../src/config');
const { resetDeliveryConfig } = require('../src/auth/reset-delivery');

test('console delivery requires explicit local development and is disabled on hosted deployments', () => {
  const config = {
    NODE_ENV: 'development', PASSWORD_RESET_DELIVERY: 'console',
    PASSWORD_RESET_APP_URL: 'http://localhost:3000'
  };
  assert.equal(resetDeliveryConfig(config)?.mode, 'console');
  assert.equal(resetDeliveryConfig({ ...config, NODE_ENV: 'production' }), null);
  assert.equal(resetDeliveryConfig({ ...config, VERCEL: '1' }), null);
  assert.equal(resetDeliveryConfig({ ...config, PASSWORD_RESET_APP_URL: 'https://example.test' }), null);
  assert.equal(resetDeliveryConfig({ ...config, PASSWORD_RESET_DELIVERY: 'smtp' }), null);
});

test('Neon reset requests, token expiry and single use, and session invalidation', async (context) => {
  if (!pool || !getSetupStatus().sessionConfigured) return context.skip('Neon and sessions are required.');
  const health = await request(app).get('/api/health');
  if (health.status !== 200) return context.skip('Neon and migrations 001–012 are required.');
  const schema = await pool.query("SELECT to_regclass('public.password_resets') AS relation");
  assert.ok(schema.rows[0].relation, 'Apply migration 013 before running the integration test.');

  const changes = { NODE_ENV: 'development', PASSWORD_RESET_DELIVERY: 'console',
    PASSWORD_RESET_APP_URL: 'http://localhost:3000' };
  const previous = Object.fromEntries(Object.keys(changes).map((key) => [key, process.env[key]]));
  const suffix = randomUUID();
  const email = `reset-${suffix}@example.test`;
  const unknownEmail = `unknown-${suffix}@example.test`;
  const oldPassword = 'reset-old-test-password';
  const newPassword = 'reset-new-test-password';
  const owner = request.agent(app);
  const otherSession = request.agent(app);
  const anonymous = request(app);
  const start = '/api/auth/password-reset/request';
  const confirm = '/api/auth/password-reset/confirm';
  let userId;

  async function issue(expired = false) {
    const token = randomBytes(32).toString('base64url');
    const hash = createHash('sha256').update(token).digest();
    await pool.query(`
      UPDATE password_resets SET status = 'issued', token_hash = $1,
        expires_at = now() + make_interval(mins => $2)
      WHERE user_id = $3
    `, [hash, expired ? -1 : 30, userId]);
    return token;
  }

  try {
    Object.assign(process.env, changes);
    delete process.env.PASSWORD_RESET_DELIVERY;
    assert.equal((await anonymous.post(start).send({ email })).body.error, 'RESET_DELIVERY_UNAVAILABLE');
    process.env.PASSWORD_RESET_DELIVERY = 'console';

    const registered = await owner.post('/api/auth/register').send({ displayName: '재설정 테스트', email, password: oldPassword });
    assert.equal(registered.status, 201);
    userId = registered.body.user.id;
    assert.equal((await otherSession.post('/api/auth/login').send({ email, password: oldPassword })).status, 200);
    const originalCookie = registered.headers['set-cookie'][0].split(';', 1)[0];

    const known = await anonymous.post(start).send({ email: email.toUpperCase() });
    const unknown = await anonymous.post(start).send({ email: unknownEmail });
    assert.equal(known.status, 202);
    assert.equal(unknown.status, 202);
    assert.deepEqual(known.body, { delivery: 'console' });
    assert.deepEqual(known.body, unknown.body);
    assert.match(known.headers['cache-control'], /no-store/);
    const job = await pool.query('SELECT status, token_hash, requested_at FROM password_resets WHERE user_id = $1', [userId]);
    assert.equal(job.rows[0].status, 'pending');
    assert.equal(job.rows[0].token_hash, null);
    assert.equal((await anonymous.post(start).send({ email })).status, 202);
    const unchanged = await pool.query('SELECT requested_at FROM password_resets WHERE user_id = $1', [userId]);
    assert.deepEqual(unchanged.rows[0].requested_at, job.rows[0].requested_at);
    assert.equal((await anonymous.post(start).send({ email: unknownEmail })).status, 202);
    assert.equal((await anonymous.post(start).send({ email: unknownEmail })).status, 429);

    const expiredToken = await issue(true);
    const expired = await anonymous.post(confirm).send({ token: expiredToken, password: newPassword });
    const incorrect = await anonymous.post(confirm).send({ token: randomBytes(32).toString('base64url'), password: newPassword });
    assert.equal(expired.status, 400);
    assert.equal(incorrect.status, 400);
    assert.equal(incorrect.body.error, 'INVALID_RESET_TOKEN');
    assert.deepEqual(expired.body, incorrect.body);

    const token = await issue();
    const attempts = await Promise.all([
      owner.post(confirm).send({ token, password: newPassword }),
      anonymous.post(confirm).send({ token, password: newPassword })
    ]);
    assert.deepEqual(attempts.map(({ status }) => status).sort(), [204, 400]);
    const replay = await anonymous.post(confirm).send({ token, password: newPassword });
    assert.equal(replay.status, 400);
    assert.equal(replay.body.error, 'INVALID_RESET_TOKEN');

    assert.equal((await owner.get('/api/auth/me')).status, 401);
    assert.equal((await otherSession.get('/api/projects')).status, 401);
    assert.equal((await anonymous.get('/api/auth/me').set('Cookie', originalCookie)).status, 401);
    assert.equal((await anonymous.post('/api/auth/login').send({ email, password: oldPassword })).status, 401);
    const login = await owner.post('/api/auth/login').send({ email, password: newPassword });
    assert.equal(login.status, 200);
    assert.equal(login.body.user.id, userId);
    const stored = await pool.query('SELECT password_hash FROM users WHERE id = $1', [userId]);
    assert.match(stored.rows[0].password_hash, /^\$argon2id\$/);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (userId) await pool.query('DELETE FROM users WHERE id = $1', [userId]);
  }
});
