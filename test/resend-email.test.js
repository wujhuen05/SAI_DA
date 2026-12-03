const assert = require('node:assert/strict');
const test = require('node:test');
const { createHash } = require('node:crypto');
const { resendEmailConfig, createResetEmail, sendResendResetEmail } = require('../src/auth/resend-email');
const { requestResendPasswordReset } = require('../src/auth/resend-password-reset');

const enabledEnv = {
  RESEND_ENABLED: 'true',
  RESEND_API_KEY: 're_test_key_that_is_never_sent',
  RESEND_FROM_EMAIL: 'SAI:DA <reset@mail.example.com>',
  APP_ORIGIN: 'https://sai-da.vercel.app'
};
const selfTestEnv = {
  ...enabledEnv,
  RESEND_FROM_EMAIL: 'onboarding@resend.dev',
  RESEND_TEST_MODE: 'true',
  RESEND_TEST_EMAIL: 'owner@example.test',
  APP_ORIGIN: 'http://localhost:3000',
  NODE_ENV: 'development'
};

function fakePool({ account = true, accountEmail = 'user@example.test', recent = false, daily = 0, monthly = 0 } = {}) {
  const state = { account, recent, daily, monthly, reset: null, transaction: false, rolledBack: false };
  const client = {
    async query(sql, values = []) {
      const query = sql.replace(/\s+/g, ' ').trim();
      if (query === 'BEGIN') { state.transaction = true; return { rowCount: null, rows: [] }; }
      if (query === 'COMMIT') { state.transaction = false; return { rowCount: null, rows: [] }; }
      if (query === 'ROLLBACK') { state.transaction = false; state.rolledBack = true; return { rowCount: null, rows: [] }; }
      if (query.startsWith('SELECT id, email FROM users')) {
        return { rowCount: state.account ? 1 : 0, rows: state.account ? [{ id: 'user-1', email: accountEmail }] : [] };
      }
      if (query.startsWith('SELECT 1 FROM password_resets')) {
        return { rowCount: state.recent ? 1 : 0, rows: state.recent ? [{ '?column?': 1 }] : [] };
      }
      if (query.startsWith('UPDATE resend_email_quota')) {
        if (state.daily >= 100 || state.monthly >= 3000) return { rowCount: 0, rows: [] };
        state.daily += 1;
        state.monthly += 1;
        return { rowCount: 1, rows: [{ daily_attempts: state.daily, monthly_attempts: state.monthly }] };
      }
      if (query.startsWith('INSERT INTO password_resets')) {
        state.reset = { userId: values[0], tokenHash: values[1], status: 'issued' };
        return { rowCount: 1, rows: [{ user_id: values[0] }] };
      }
      if (query.startsWith("UPDATE password_resets SET status = 'failed'")) {
        if (state.reset?.status === 'issued' && state.reset.tokenHash.equals(values[0])) {
          state.reset = { ...state.reset, tokenHash: null, status: 'failed' };
          return { rowCount: 1, rows: [] };
        }
        return { rowCount: 0, rows: [] };
      }
      assert.fail(`Unexpected fake database query: ${query}`);
    },
    release() { state.released = true; }
  };
  return {
    state,
    pool: {
      async connect() { return client; },
      async query(...args) { return client.query(...args); }
    }
  };
}

test('Resend is off by default and requires a complete HTTPS custom-domain configuration', () => {
  assert.equal(resendEmailConfig({}), null);
  assert.equal(resendEmailConfig({ ...enabledEnv, RESEND_ENABLED: 'false' }), null);
  assert.equal(resendEmailConfig({ ...enabledEnv, RESEND_API_KEY: '' }), null);
  assert.equal(resendEmailConfig({ ...enabledEnv, APP_ORIGIN: 'http://sai-da.vercel.app' }), null);
  assert.equal(resendEmailConfig({ ...enabledEnv, APP_ORIGIN: 'https://sai-da.vercel.app/path' }), null);
  assert.equal(resendEmailConfig({ ...enabledEnv, RESEND_FROM_EMAIL: 'onboarding@resend.dev' }), null);
  assert.deepEqual(resendEmailConfig(enabledEnv), {
    apiKey: enabledEnv.RESEND_API_KEY,
    from: enabledEnv.RESEND_FROM_EMAIL,
    origin: 'https://sai-da.vercel.app',
    testMode: false,
    testEmail: null
  });
});

test('resend.dev is available only in explicit self-test mode with the configured account address', () => {
  assert.deepEqual(resendEmailConfig(selfTestEnv), {
    apiKey: enabledEnv.RESEND_API_KEY,
    from: 'onboarding@resend.dev',
    origin: 'http://localhost:3000',
    testMode: true,
    testEmail: 'owner@example.test'
  });
  assert.equal(resendEmailConfig({ ...selfTestEnv, RESEND_TEST_EMAIL: '' }), null);
  assert.equal(resendEmailConfig({ ...selfTestEnv, RESEND_TEST_MODE: 'false' }), null);
  assert.equal(resendEmailConfig({ ...selfTestEnv, RESEND_FROM_EMAIL: 'reset@example.test' }), null);
  assert.equal(resendEmailConfig({ ...selfTestEnv, VERCEL: '1', APP_ORIGIN: 'http://localhost:3000' }), null);
});

test('reset email is Korean HTML and text with a 30-minute fragment link', () => {
  const token = 'A'.repeat(43);
  const message = createResetEmail('https://sai-da.vercel.app', token);
  const link = new URL(message.url);
  assert.equal(link.origin, 'https://sai-da.vercel.app');
  assert.equal(link.pathname, '/reset-password');
  assert.equal(link.search, '');
  assert.equal(new URLSearchParams(link.hash.slice(1)).get('token'), token);
  assert.match(message.html, /30분/);
  assert.match(message.html, /본인이 요청하지 않았다면/);
  assert.match(message.text, /30분/);
  assert.match(message.text, /본인이 요청하지 않았다면/);
});

test('Resend adapter uses server authorization and one mocked API call', async () => {
  const config = resendEmailConfig(enabledEnv);
  const token = 'B'.repeat(43);
  let captured;
  let calls = 0;
  await sendResendResetEmail({
    config,
    to: 'user@example.test',
    token,
    fetchImpl: async (url, options) => {
      calls += 1;
      captured = { url, options, body: JSON.parse(options.body) };
      return { ok: true };
    }
  });
  assert.equal(calls, 1);
  assert.equal(captured.url, 'https://api.resend.com/emails');
  assert.equal(captured.options.method, 'POST');
  assert.equal(captured.options.headers.Authorization, `Bearer ${enabledEnv.RESEND_API_KEY}`);
  assert.match(captured.options.headers['Idempotency-Key'], /^password-reset-/);
  assert.deepEqual(captured.body.to, ['user@example.test']);
  assert.match(captured.body.html, /새 비밀번호 설정/);
  assert.equal(captured.body.text.includes(token), true);
});

test('Resend API failures become a safe generic error without reading provider response details', async () => {
  await assert.rejects(
    sendResendResetEmail({
      config: resendEmailConfig(enabledEnv), to: 'user@example.test', token: 'C'.repeat(43),
      fetchImpl: async () => ({ ok: false, text: async () => { throw new Error('must not read body'); } })
    }),
    { message: 'RESEND_DELIVERY_FAILED' }
  );
});

test('self-test mode blocks every recipient except the Resend account email before API call', async () => {
  let calls = 0;
  await assert.rejects(sendResendResetEmail({
    config: resendEmailConfig(selfTestEnv),
    to: 'someone-else@example.test',
    token: 'D'.repeat(43),
    fetchImpl: async () => { calls += 1; return { ok: true }; }
  }), { message: 'RESEND_TEST_RECIPIENT_BLOCKED' });
  assert.equal(calls, 0);

  await sendResendResetEmail({
    config: resendEmailConfig(selfTestEnv),
    to: 'OWNER@example.test',
    token: 'E'.repeat(43),
    fetchImpl: async (_url, options) => {
      calls += 1;
      assert.deepEqual(JSON.parse(options.body).to, ['owner@example.test']);
      return { ok: true };
    }
  });
  assert.equal(calls, 1);
});

test('self-test request rejects non-owner addresses before database lookup', async () => {
  const result = await requestResendPasswordReset('other@example.test', {
    pool: { connect: async () => assert.fail('database lookup should be blocked') },
    config: resendEmailConfig(selfTestEnv),
    sendEmail: async () => assert.fail('email must not be sent')
  });
  assert.equal(result.status, 'ignored');
});

test('self-test accepts the configured address only when it is the email on the matched account', async () => {
  const { pool, state } = fakePool({ accountEmail: 'owner@example.test' });
  const sent = [];
  const result = await requestResendPasswordReset('OWNER@example.test', {
    pool,
    config: resendEmailConfig(selfTestEnv),
    sendEmail: async (message) => sent.push(message)
  });
  assert.equal(result.status, 'sent');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'owner@example.test');
  assert.equal(state.daily, 1);
});

test('registered account sends once and persists only a SHA-256 token digest', async () => {
  const { pool, state } = fakePool();
  const sent = [];
  const result = await requestResendPasswordReset('user@example.test', {
    pool,
    config: resendEmailConfig(enabledEnv),
    sendEmail: async (message) => sent.push(message),
    logError: () => assert.fail('unexpected delivery error')
  });
  assert.equal(result.status, 'sent');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'user@example.test');
  assert.match(sent[0].token, /^[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(state.reset.tokenHash, createHash('sha256').update(sent[0].token).digest());
  assert.notEqual(state.reset.tokenHash.toString(), sent[0].token);
  assert.equal(state.daily, 1);
  assert.equal(state.monthly, 1);
  assert.equal(state.released, true);
});

test('unknown, cooled-down, and quota-limited accounts never invoke the sender', async () => {
  const cases = [
    [{ account: false }, 'ignored'],
    [{ recent: true }, 'throttled'],
    [{ daily: 100 }, 'limited'],
    [{ monthly: 3000 }, 'limited']
  ];
  for (const [options, expected] of cases) {
    const { pool } = fakePool(options);
    let calls = 0;
    const result = await requestResendPasswordReset('address@example.test', {
      pool, config: resendEmailConfig(enabledEnv), sendEmail: async () => { calls += 1; }
    });
    assert.equal(result.status, expected);
    assert.equal(calls, 0);
  }
});

test('provider failure invalidates the token and logs no recipient, token, or URL', async () => {
  const { pool, state } = fakePool();
  const logs = [];
  const result = await requestResendPasswordReset('user@example.test', {
    pool,
    config: resendEmailConfig(enabledEnv),
    sendEmail: async ({ token }) => { throw new Error(`secret ${token} https://sai-da.vercel.app/reset-password`); },
    logError: (message) => logs.push(message)
  });
  assert.equal(result.status, 'failed');
  assert.equal(state.reset.status, 'failed');
  assert.equal(state.reset.tokenHash, null);
  assert.deepEqual(logs, ['Password reset email delivery failed.']);
});

test('missing delivery config never opens a database connection or attempts a send', async () => {
  const result = await requestResendPasswordReset('user@example.test', {
    pool: { connect: async () => assert.fail('database should not be accessed') },
    config: null,
    sendEmail: async () => assert.fail('email should not be sent')
  });
  assert.equal(result.status, 'disabled');
});
