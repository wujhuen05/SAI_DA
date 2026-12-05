const assert = require('node:assert/strict');
const { randomInt, randomUUID } = require('node:crypto');
const test = require('node:test');
const request = require('supertest');
const { getKakaoUser } = require('../src/auth/kakao');
const { isLocalTestDatabase } = require('../src/reminders/database-safety');
const { pool } = require('../src/db/pool');
const app = require('../src/app');

test('Kakao nickname comes from the consented profile and respects the name limit', async (t) => {
  let account;
  t.mock.method(globalThis, 'fetch', async () => new Response(
    `{"id":90071992547412345,"kakao_account":${JSON.stringify(account)}}`
  ));
  account = { profile: { nickname: '  새 이름  ' } };
  assert.deepEqual(await getKakaoUser('fixture'), {
    providerUserId: '90071992547412345', nickname: '새 이름', email: null
  });
  for (const data of [
    {},
    { profile_nickname_needs_agreement: true, profile: { nickname: '동의 전' } },
    { profile: { nickname: ' ' } },
    { profile: { nickname: 'a\u0000b' } },
  ]) {
    account = data;
    assert.equal((await getKakaoUser('fixture')).nickname, null);
  }
  account = { profile: { nickname: '가'.repeat(79) + '🍀extra' } };
  assert.equal((await getKakaoUser('fixture')).nickname, '가'.repeat(79) + '🍀');
});

test('local OAuth uses the nickname for signup and only imports a fallback with explicit consent', async (t) => {
  if (!pool || !isLocalTestDatabase(process.env.DATABASE_URL)) return t.skip('Requires isolated PostgreSQL test DB.');
  const settings = {
    KAKAO_REST_API_KEY: 'fixture-rest-key',
    KAKAO_CLIENT_SECRET: 'fixture-client-secret',
    KAKAO_REDIRECT_URI: 'http://localhost:3000/api/auth/kakao/callback'
  };
  const previous = Object.fromEntries(Object.keys(settings).map((key) => [key, process.env[key]]));
  Object.assign(process.env, settings);
  let id = String(randomInt(10_000_000, 99_999_999));
  let account;
  const userIds = [];
  let projectId;
  const trustProxy = app.get('trust proxy');
  app.set('trust proxy', 1);
  t.after(async () => {
    app.set('trust proxy', trustProxy);
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    try {
      if (projectId) await pool.query('DELETE FROM projects WHERE id=$1', [projectId]);
      if (userIds.length) await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [userIds]);
    } finally {
      await pool.end();
    }
  });
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url === 'https://kauth.kakao.com/oauth/token') return Response.json({ access_token: 'fixture' });
    if (url === 'https://kapi.kakao.com/v2/user/me') return Response.json({ id, kakao_account: account });
    assert.fail('Unexpected outbound endpoint');
  });
  const begin = async (agent, suffix = '') => {
    const started = await agent.post('/api/auth/kakao' + suffix);
    assert.equal(started.status, 200, JSON.stringify(started.body));
    const authorization = new URL(started.body.authorizationUrl);
    assert.equal(authorization.searchParams.get('scope'), suffix === '/nickname' ? 'profile_nickname' : null);
    return authorization.searchParams.get('state');
  };
  const finish = (agent, state) => agent.get('/api/auth/kakao/callback').query({ state, code: 'fixture-code' });
  const me = async (agent) => (await agent.get('/api/auth/me')).body.user;

  const first = request.agent(app).set('X-Forwarded-For', '192.0.2.1');
  account = { profile: { nickname: '첫 닉네임' } };
  assert.match((await finish(first, await begin(first))).headers.location, /kakaoLogin=1/);
  const firstUser = await me(first);
  userIds.push(firstUser.id);
  assert.equal(firstUser.displayName, '첫 닉네임');
  const renamed = await first.patch('/api/auth/me').send({ displayName: '  직접 선택한 이름  ' });
  assert.equal(renamed.status, 200);
  assert.deepEqual(renamed.body.user, { id: firstUser.id, displayName: '직접 선택한 이름' });
  account = { profile: { nickname: '다른 카카오 닉네임' } };
  await finish(first, await begin(first));
  assert.equal((await me(first)).displayName, '직접 선택한 이름');
  assert.equal((await first.post('/api/auth/kakao/nickname')).status, 409);

  const existing = request.agent(app).set('X-Forwarded-For', '192.0.2.2');
  id = String(Number(id) + 1);
  const existingId = id;
  account = {};
  await finish(existing, await begin(existing));
  const existingUser = await me(existing);
  userIds.push(existingUser.id);
  assert.equal(existingUser.displayName, '카카오 사용자');
  account = { profile: { nickname: '가져온 닉네임' } };
  await finish(existing, await begin(existing));
  assert.equal((await me(existing)).displayName, '카카오 사용자');

  const wrongAccount = await begin(existing, '/nickname');
  id = String(Number(id) + 1);
  assert.match((await finish(existing, wrongAccount)).headers.location, /kakaoNicknameError=account_mismatch/);
  id = existingId;
  account = { profile_nickname_needs_agreement: true };
  assert.match((await finish(existing, await begin(existing, '/nickname'))).headers.location, /kakaoNicknameError=nickname_missing/);
  assert.equal((await me(existing)).displayName, '카카오 사용자');
  account = { profile: { nickname: '가져온 닉네임' } };
  const pending = await begin(existing, '/nickname');
  assert.equal((await existing.patch('/api/auth/me').send({ displayName: '새로 선택한 이름' })).status, 200);
  assert.match((await finish(existing, pending)).headers.location, /kakaoNicknameError=profile_changed/);
  assert.equal((await me(existing)).displayName, '새로 선택한 이름');
  await pool.query("UPDATE users SET display_name='카카오 사용자' WHERE id=$1", [existingUser.id]);

  const project = await existing.post('/api/projects').send({ name: '닉네임 연동 테스트' });
  assert.equal(project.status, 201);
  projectId = project.body.project.id;
  const tasks = `/api/work/projects/${projectId}/tasks`;
  assert.equal((await existing.post(tasks).send({
    title: '담당자 확인', description: '', requirements: '', assigneeId: existingUser.id,
    dueAt: '2030-01-01T00:00:00Z'
  })).status, 201);
  assert.match((await finish(existing, await begin(existing, '/nickname'))).headers.location, /kakaoNickname=updated/);
  assert.equal((await me(existing)).displayName, '가져온 닉네임');
  assert.equal((await existing.patch('/api/auth/me').send({ displayName: '사이:다 표시 이름' })).status, 200);
  const members = await existing.get(`/api/projects/${projectId}/members`);
  assert.equal(members.body.members.find(({ id }) => id === existingUser.id).displayName, '사이:다 표시 이름');
  assert.equal((await existing.get(tasks)).body.tasks[0].assigneeName, '사이:다 표시 이름');

  const email = `fixture-${randomUUID()}@example.test`;
  const emailUser = request.agent(app).set('X-Forwarded-For', '192.0.2.4');
  const registration = await emailUser.post('/api/auth/register').send({
    email, displayName: '이메일 사용자', password: 'local-test-only-password'
  });
  assert.equal(registration.status, 201);
  userIds.push(registration.body.user.id);
  assert.equal((await request(app).patch('/api/auth/me').send({ displayName: '로그인 전' })).status, 401);
  assert.equal((await emailUser.patch('/api/auth/me').send({ displayName: '타인 수정', userId: firstUser.id })).status, 400);
  for (const invalid of ['　 ', '가'.repeat(81), '<이름>', '두\n줄', '이\u202e름', '\u200b', 2]) {
    assert.equal((await emailUser.patch('/api/auth/me').send({ displayName: invalid })).status, 400);
  }
  const localName = '팀원 (개발) & 빌드 🍀';
  const emailRename = await emailUser.patch('/api/auth/me').send({ displayName: localName });
  assert.equal(emailRename.status, 200);
  assert.equal((await me(emailUser)).displayName, localName);
  assert.equal((await me(first)).displayName, '직접 선택한 이름');
  id = String(Number(id) + 1);
  account = { email, is_email_valid: true, is_email_verified: true, profile: { nickname: '다른 카카오 계정' } };
  const collision = request.agent(app).set('X-Forwarded-For', '192.0.2.3');
  assert.match((await finish(collision, await begin(collision))).headers.location, /kakaoError=email_exists/);
  assert.equal((await collision.get('/api/auth/me')).status, 401);
});
