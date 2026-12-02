const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const {
  encryptToken,
  decryptToken,
  hasTokenEncryptionKey,
  getValidKakaoAccessToken
} = require('../src/notifications/kakao-credentials');
const {
  KakaoMessageError,
  buildKakaoMemoTemplate,
  createKakaoMessageAdapter
} = require('../src/notifications/kakao-message-adapter');
const {
  categoryForEvent,
  categoryPreferenceEnabled,
  kakaoDeliveryAvailability,
  isQuietHours
} = require('../src/notifications/kakao-notification-policy');
const { dispatchKakaoCandidate, safeErrorCode } = require('../src/notifications/kakao-dispatcher');

const letterNotice = '사이:다에 새로운 마음의 편지가 도착했어요. 내용을 확인하려면 사이:다에 로그인해 주세요.';

test('Kakao tokens are authenticated-encrypted and bound to a user id', () => {
  const previousKey = process.env.KAKAO_TOKEN_ENCRYPTION_KEY;
  process.env.KAKAO_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 0x5a).toString('base64');
  try {
    assert.equal(hasTokenEncryptionKey(), true);
    const encrypted = encryptToken('secret-access-token', 'user-one');
    assert.doesNotMatch(encrypted, /secret-access-token/);
    assert.equal(decryptToken(encrypted, 'user-one'), 'secret-access-token');
    assert.throws(() => decryptToken(encrypted, 'user-two'), /KAKAO_TOKEN_DECRYPT_FAILED/);
  } finally {
    if (previousKey === undefined) delete process.env.KAKAO_TOKEN_ENCRYPTION_KEY;
    else process.env.KAKAO_TOKEN_ENCRYPTION_KEY = previousKey;
  }
});

test('expired access token refresh uses the matching user refresh token and stores only ciphertext', async () => {
  const previousKey = process.env.KAKAO_TOKEN_ENCRYPTION_KEY;
  process.env.KAKAO_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 0x31).toString('base64');
  const userId = 'recipient-user';
  const refreshExpiresAt = new Date(Date.now() + 60 * 24 * 60 * 60 * 1000);
  const storedRefresh = encryptToken('old-refresh-secret', userId);
  const statements = [];
  let tokenPassedToRefresh;
  const client = {
    async query(sql, params = []) {
      statements.push({ sql, params });
      if (sql.includes('SELECT access_token_encrypted')) return {
        rowCount: 1,
        rows: [{
          access_token_encrypted: null,
          refresh_token_encrypted: storedRefresh,
          access_expires_at: new Date(Date.now() - 1000),
          refresh_expires_at: refreshExpiresAt,
          granted_scopes: ['talk_message'],
          revoked_at: null
        }]
      };
      return { rowCount: 1, rows: [] };
    },
    release() {}
  };
  try {
    const accessToken = await getValidKakaoAccessToken({ connect: async () => client }, userId, {
      getConfig: () => ({ restApiKey: 'fake-rest-key', clientSecret: 'fake-client-secret' }),
      refreshTokens: async (refreshToken) => {
        tokenPassedToRefresh = refreshToken;
        return { access_token: 'new-access-secret', refresh_token: 'new-refresh-secret', expires_in: 3600, refresh_token_expires_in: 5184000 };
      }
    });
    assert.equal(accessToken, 'new-access-secret');
    assert.equal(tokenPassedToRefresh, 'old-refresh-secret');
    const update = statements.find(({ sql }) => sql.includes('SET access_token_encrypted=$2'));
    assert.ok(update);
    assert.equal(update.params[0], userId);
    assert.equal(decryptToken(update.params[1], userId), 'new-access-secret');
    assert.equal(decryptToken(update.params[2], userId), 'new-refresh-secret');
    assert.equal(update.params.includes('new-access-secret'), false);
    assert.equal(update.params.includes('new-refresh-secret'), false);
  } finally {
    if (previousKey === undefined) delete process.env.KAKAO_TOKEN_ENCRYPTION_KEY;
    else process.env.KAKAO_TOKEN_ENCRYPTION_KEY = previousKey;
  }
});

test('message templates contain only generic, category-safe text', () => {
  const letter = buildKakaoMemoTemplate('letter', 'https://saida.example');
  assert.equal(letter.text, letterNotice);
  assert.equal(letter.link.web_url, 'https://saida.example/login');
  assert.equal(JSON.stringify(letter).includes('sender'), false);
  assert.throws(() => buildKakaoMemoTemplate('unknown', 'https://saida.example'), KakaoMessageError);
  for (const category of ['assignment', 'deadline', 'project']) {
    const template = buildKakaoMemoTemplate(category, 'https://saida.example');
    assert.doesNotMatch(template.text, /프로젝트명|업무명|발신자/);
    assert.equal(template.link.mobile_web_url, 'https://saida.example/login');
  }
});

test('adapter never calls Kakao while sending is disabled or consent is absent', async () => {
  let fetchCount = 0;
  const adapter = createKakaoMessageAdapter({
    fetchImpl: async () => { fetchCount += 1; throw new Error('unexpected request'); },
    isEnabled: () => false,
    appOrigin: 'https://saida.example'
  });
  await assert.rejects(adapter.sendToMe({ accessToken: 'fake-token', scopes: ['talk_message'], category: 'letter' }),
    { code: 'KAKAO_MESSAGE_SENDING_DISABLED' });
  const enabledAdapter = createKakaoMessageAdapter({
    fetchImpl: async () => { fetchCount += 1; throw new Error('unexpected request'); },
    isEnabled: () => true,
    appOrigin: 'https://saida.example'
  });
  await assert.rejects(enabledAdapter.sendToMe({ accessToken: 'fake-token', scopes: [], category: 'letter' }),
    { code: 'KAKAO_MESSAGE_CONSENT_REQUIRED' });
  assert.equal(fetchCount, 0);
});

test('adapter uses a fake API response and reports no unapproved friend sending', async () => {
  let requestSeen;
  const adapter = createKakaoMessageAdapter({
    fetchImpl: async (url, options) => {
      requestSeen = { url, options };
      return { ok: true, status: 200, json: async () => ({ result_code: 0 }) };
    },
    isEnabled: () => true,
    appOrigin: 'https://saida.example'
  });
  assert.deepEqual(await adapter.sendToMe({
    accessToken: 'fake-access-token', scopes: ['talk_message'], category: 'letter'
  }), { sent: true });
  assert.equal(requestSeen.url, 'https://kapi.kakao.com/v2/api/talk/memo/default/send');
  assert.equal(requestSeen.options.headers.Authorization, 'Bearer fake-access-token');
  const form = new URLSearchParams(requestSeen.options.body);
  const payload = JSON.parse(form.get('template_object'));
  assert.equal(payload.text, letterNotice);
  assert.doesNotMatch(form.get('template_object'), /가짜업무명|프로젝트명|보낸 사람/);
  await assert.rejects(adapter.sendToFriend(), { code: 'KAKAO_FRIEND_SEND_PERMISSION_REQUIRED' });
});

test('adapter maps API errors to safe codes without exposing response details', async () => {
  const adapter = createKakaoMessageAdapter({
    fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({ error_description: 'private token details' }) }),
    isEnabled: () => true,
    appOrigin: 'https://saida.example'
  });
  await assert.rejects(adapter.sendToMe({ accessToken: 'fake', scopes: ['talk_message'], category: 'assignment' }),
    (error) => error.code === 'KAKAO_ACCESS_TOKEN_EXPIRED' && !error.message.includes('private token details'));
  assert.equal(safeErrorCode(new Error('Bearer do-not-log')), 'KAKAO_MESSAGE_SEND_FAILED');
});

test('event categories, preferences, consent and readiness are checked independently', () => {
  assert.equal(categoryForEvent('task_assigned'), 'assignment');
  assert.equal(categoryForEvent('new_letter'), 'letter');
  assert.equal(categoryForEvent('task_updated'), null);
  assert.equal(categoryPreferenceEnabled({ notifications_enabled: true, letter_enabled: true }, 'letter'), true);
  assert.equal(categoryPreferenceEnabled({ notifications_enabled: false, letter_enabled: true }, 'letter'), false);
  const base = {
    accountLinked: true,
    consentGranted: true,
    tokenEncryptionConfigured: true,
    accessTokenStored: true,
    refreshTokenStored: true,
    refreshTokenValid: true,
    sendingEnabled: false,
    notificationsEnabled: true
  };
  assert.deepEqual(kakaoDeliveryAvailability(base), { available: false, reason: 'sending_disabled' });
  assert.equal(kakaoDeliveryAvailability({ ...base, consentGranted: false }).reason, 'message_consent_required');
  assert.equal(kakaoDeliveryAvailability({ ...base, refreshTokenStored: false }).reason, 'refresh_token_required');
});

test('quiet hours honor Asia/Seoul and overnight windows', () => {
  assert.equal(isQuietHours({ enabled: true, start: '22:00', end: '08:00' }, new Date('2026-12-02T14:00:00Z')), true);
  assert.equal(isQuietHours({ enabled: true, start: '22:00', end: '08:00' }, new Date('2026-12-02T01:00:00Z')), false);
  assert.equal(isQuietHours({ enabled: true, start: '08:00', end: '22:00' }, new Date('2026-12-02T01:00:00Z')), true);
  assert.equal(isQuietHours({ enabled: false, start: '22:00', end: '08:00' }, new Date('2026-12-02T14:00:00Z')), false);
});

test('dispatcher holds candidates before touching the API while sending is off', async () => {
  const previous = process.env.KAKAO_MESSAGE_ENABLED;
  process.env.KAKAO_MESSAGE_ENABLED = 'false';
  let queried = false;
  try {
    const result = await dispatchKakaoCandidate({ query: async () => { queried = true; } }, 'outbox-a', {
      adapter: { sendToMe: async () => { throw new Error('must not send'); } }
    });
    assert.deepEqual(result, { status: 'held', reason: 'sending_disabled' });
    assert.equal(queried, false);
  } finally {
    if (previous === undefined) delete process.env.KAKAO_MESSAGE_ENABLED;
    else process.env.KAKAO_MESSAGE_ENABLED = previous;
  }
});

test('missing encryption key holds dispatch even when the send flag is true', async () => {
  const previousKey = process.env.KAKAO_TOKEN_ENCRYPTION_KEY;
  const previousEnabled = process.env.KAKAO_MESSAGE_ENABLED;
  delete process.env.KAKAO_TOKEN_ENCRYPTION_KEY;
  process.env.KAKAO_MESSAGE_ENABLED = 'true';
  let queries = 0;
  let sendCount = 0;
  try {
    const result = await dispatchKakaoCandidate({ query: async () => { queries += 1; } }, 'outbox-a', {
      adapter: { sendToMe: async () => { sendCount += 1; } },
      getAccessToken: async () => 'must-not-be-requested'
    });
    assert.deepEqual(result, { status: 'held', reason: 'token_encryption_not_configured' });
    assert.equal(queries, 0);
    assert.equal(sendCount, 0);
  } finally {
    if (previousKey === undefined) delete process.env.KAKAO_TOKEN_ENCRYPTION_KEY;
    else process.env.KAKAO_TOKEN_ENCRYPTION_KEY = previousKey;
    if (previousEnabled === undefined) delete process.env.KAKAO_MESSAGE_ENABLED;
    else process.env.KAKAO_MESSAGE_ENABLED = previousEnabled;
  }
});

test('dispatcher claims an event once, scopes credentials to its recipient, and sends no project data', async () => {
  const previous = process.env.KAKAO_MESSAGE_ENABLED;
  const previousKey = process.env.KAKAO_TOKEN_ENCRYPTION_KEY;
  process.env.KAKAO_MESSAGE_ENABLED = 'true';
  process.env.KAKAO_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 0x71).toString('base64');
  const candidate = {
    id: 'outbox-id',
    user_id: 'recipient-user',
    category: 'letter',
    status: 'candidate',
    notifications_enabled: true,
    assignment_enabled: false,
    deadline_enabled: false,
    project_enabled: false,
    letter_enabled: true,
    quiet_hours_enabled: false,
    quiet_start: '22:00',
    quiet_end: '08:00',
    account_linked: true,
    consent_granted: true,
    refresh_token_ready: true
  };
  let sendCount = 0;
  const recipientIds = [];
  const statements = [];
  const pool = {
    async query(sql, params) {
      statements.push({ sql, params });
      if (sql.includes('FROM kakao_notification_outbox o')) return { rowCount: 1, rows: [{ ...candidate }] };
      if (sql.includes("SET status='sending'")) {
        if (candidate.status !== 'candidate') return { rowCount: 0, rows: [] };
        candidate.status = 'sending';
        return { rowCount: 1, rows: [{ user_id: candidate.user_id, category: candidate.category }] };
      }
      if (sql.includes('SELECT granted_scopes')) return { rowCount: 1, rows: [{ granted_scopes: ['talk_message'] }] };
      if (sql.includes("SET status='sent'")) {
        candidate.status = 'sent';
        return { rowCount: 1, rows: [] };
      }
      return { rowCount: 1, rows: [] };
    }
  };
  const adapter = {
    async sendToMe(message) {
      sendCount += 1;
      assert.equal(message.category, 'letter');
      assert.deepEqual(message.scopes, ['talk_message']);
      assert.deepEqual(Object.keys(message).sort(), ['accessToken', 'category', 'scopes']);
    }
  };
  try {
    const options = { adapter, getAccessToken: async (userId) => {
      recipientIds.push(userId);
      return 'fake-recipient-token';
    } };
    assert.deepEqual(await dispatchKakaoCandidate(pool, 'outbox-id', options), { status: 'sent' });
    assert.deepEqual(await dispatchKakaoCandidate(pool, 'outbox-id', options), { status: 'sent' });
    assert.equal(sendCount, 1);
    assert.deepEqual(recipientIds, ['recipient-user']);
    assert.equal(statements.some(({ sql }) => /letter_body|sender_user_id|message_payload/i.test(sql)), false);
  } finally {
    if (previous === undefined) delete process.env.KAKAO_MESSAGE_ENABLED;
    else process.env.KAKAO_MESSAGE_ENABLED = previous;
    if (previousKey === undefined) delete process.env.KAKAO_TOKEN_ENCRYPTION_KEY;
    else process.env.KAKAO_TOKEN_ENCRYPTION_KEY = previousKey;
  }
});

test('migration deduplicates by internal notification and scopes outbox rows to project membership', () => {
  const migration = fs.readFileSync(path.join(__dirname, '../db/migrations/017_kakao_notifications.sql'), 'utf8');
  assert.match(migration, /notification_id uuid NOT NULL UNIQUE REFERENCES project_notifications\(id\)/);
  assert.match(migration, /FOREIGN KEY \(project_id, user_id\) REFERENCES project_members\(project_id, user_id\)/);
  assert.match(migration, /ON CONFLICT\(notification_id\) DO NOTHING/);
  assert.match(migration, /EXCEPTION WHEN OTHERS THEN[\s\S]*RETURN NEW/);
  assert.doesNotMatch(migration, /letter_body|sender_user_id|message_payload/i);
});
