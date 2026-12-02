const assert = require('node:assert/strict');
const test = require('node:test');
const express = require('express');
const request = require('supertest');
const OpenAI = require('openai');
const { createRewriteService } = require('../src/letters/rewrite');
const { createRewriteRouter } = require('../src/routes/letters');
const { getSetupStatus } = require('../src/config');

const enabled = { OPENAI_ENABLED: 'true', OPENAI_COST_CONFIRMED: 'true', OPENAI_API_KEY: 'fake-key-for-test' };
const input = { original: '아 좀 답장 빨리했으면 좋겠어', tone: 'soft', audience: 'teammate', externalConsent: true };
const generated = '답장을 조금 더 빨리 받을 수 있으면 좋겠어요.';
const completed = { id: 'mock-response', object: 'response', status: 'completed', output: [
  { type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: generated }] }
] };

function fixture(env = enabled, response = completed, status = 200) {
  const calls = [];
  const service = createRewriteService({
    env,
    createClient(options) {
      assert.equal(options.maxRetries, 0);
      assert.equal(options.timeout, 15_000);
      assert.equal(options.logLevel, 'off');
      return new OpenAI({
        ...options,
        fetch: async (url, init) => {
          calls.push({ url: String(url), body: JSON.parse(init.body) });
          if (response instanceof Error) throw response;
          return Response.json(response, { status });
        },
      });
    },
  });
  return { service, calls };
}

test('official SDK uses only the letter input and fixed OpenAI response options', async () => {
  const { service, calls } = fixture();
  for (const [tone, label] of [['soft', '부드럽게'], ['polite', '정중하게'], ['concise', '간결하게']]) {
    assert.deepEqual(await service.rewrite('user-id', {
      ...input, tone, audience: 'instructor', recipientIds: ['private-id'], projectId: 'private-project',
    }), { draft: generated, source: 'openai' });
    const { url, body } = calls.at(-1);
    assert.equal(url, 'https://api.openai.com/v1/responses');
    assert.equal(body.model, 'gpt-5.4-mini-2026-03-17');
    assert.equal(body.store, false);
    assert.equal(body.max_output_tokens, 400);
    assert.equal(body.tools, undefined);
    assert.deepEqual(JSON.parse(body.input), { original: input.original, tone: label, audience: '교수·지도자' });
  }
});

test('key alone, missing cost confirmation, missing key, and invalid input never reach the SDK transport', async () => {
  for (const [env, code] of [
    [{ OPENAI_API_KEY: 'fake' }, 'OPENAI_DISABLED'],
    [{ ...enabled, OPENAI_COST_CONFIRMED: 'false' }, 'OPENAI_DISABLED'],
    [{ ...enabled, OPENAI_API_KEY: '' }, 'OPENAI_KEY_MISSING'],
  ]) {
    const { service, calls } = fixture(env);
    assert.equal(service.status().code, code);
    await assert.rejects(service.rewrite('user', input), { code });
    assert.equal(calls.length, 0);
  }
  const { service, calls } = fixture();
  await assert.rejects(service.rewrite('user', { ...input, externalConsent: 'true' }), { code: 'EXTERNAL_CONSENT_REQUIRED' });
  await assert.rejects(service.rewrite('user', { ...input, original: 'x'.repeat(2001) }), { code: 'INVALID_REWRITE_INPUT' });
  await assert.rejects(service.rewrite('user', { ...input, tone: 'constructor' }), { code: 'INVALID_REWRITE_INPUT' });
  assert.equal(calls.length, 0);
});

test('SDK errors and incomplete responses never echo the original or produce a false draft', async () => {
  for (const [response, status, code] of [
    [{ error: { code: 'insufficient_quota', message: input.original } }, 429, 'OPENAI_QUOTA'],
    [{ error: { code: 'rate_limit_exceeded', message: input.original } }, 429, 'OPENAI_RATE_LIMIT'],
    [new Error(input.original), 200, 'OPENAI_REQUEST_FAILED'],
    [{ ...completed, status: 'incomplete' }, 200, 'OPENAI_INVALID_RESPONSE'],
    [{ ...completed, output: [] }, 200, 'OPENAI_INVALID_RESPONSE'],
  ]) {
    const { service, calls } = fixture(enabled, response, status);
    await assert.rejects(service.rewrite('user', input), (err) => err.code === code && !err.message.includes(input.original));
    assert.equal(calls.length, 1);
  }
});

test('daily limits are enforced before making provider requests', async () => {
  const { service, calls } = fixture();
  for (let user = 0; user < 4; user++) {
    await Promise.all(Array.from({ length: 5 }, () => service.rewrite(String(user), input)));
    await assert.rejects(service.rewrite(String(user), input), { code: 'REWRITE_LIMIT' });
  }
  await assert.rejects(service.rewrite('another-user', input), { code: 'REWRITE_LIMIT' });
  assert.equal(calls.length, 20);
});

test('Express rewrite route checks authentication, membership and consent before forwarding', async (context) => {
  const { databaseConfigured, sessionConfigured } = getSetupStatus();
  if (!databaseConfigured || !sessionConfigured) return context.skip('Set the project authentication configuration.');
  const { service, calls } = fixture();
  const reads = [];
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    if (req.get('x-fixture-user')) req.session = { userId: req.get('x-fixture-user') };
    next();
  });
  app.use(createRewriteRouter({
    service,
    pool: () => ({ async query(sql, parameters) {
      reads.push({ sql, parameters });
      return { rowCount: parameters[1] === 'member' ? 1 : 0 };
    } }),
  }));
  const route = '/projects/f8a5ead9-1c34-4b02-b418-f17cdd99c6d2/rewrite';
  assert.equal((await request(app).post(route).send(input)).status, 401);
  assert.equal((await request(app).post(route).set('x-fixture-user', 'outsider').send(input)).status, 404);
  assert.equal((await request(app).get(route).set('x-fixture-user', 'outsider')).status, 404);
  const missing = await request(app).post(route).set('x-fixture-user', 'member').send({ ...input, externalConsent: false });
  assert.equal(missing.body.error, 'EXTERNAL_CONSENT_REQUIRED');
  assert.equal(calls.length, 0);
  const result = await request(app).post(route).set('x-fixture-user', 'member').send(input);
  assert.equal(result.status, 200);
  assert.match(result.headers['cache-control'], /no-store/);
  assert.deepEqual(result.body, { draft: generated, source: 'openai' });
  assert.equal(calls.length, 1);
  assert.ok(reads.every(({ sql, parameters }) => sql.startsWith('SELECT') && !parameters.includes(input.original)));
});
