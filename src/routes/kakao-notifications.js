const { Router } = require('express');
const { requirePool } = require('../db/pool');
const { requireAuthSetup, requireAuth, handleDatabaseError } = require('../middleware/auth');
const { getKakaoScopes, revokeKakaoScopes } = require('../auth/kakao');
const { getValidKakaoAccessToken } = require('../notifications/kakao-credentials');
const { kakaoDeliveryAvailability } = require('../notifications/kakao-notification-policy');

const router = Router();
router.use(requireAuthSetup, requireAuth);
const { hasTokenEncryptionKey } = require('../notifications/kakao-credentials');

const booleanFields = [
  'notificationsEnabled',
  'assignmentEnabled',
  'deadlineEnabled',
  'projectEnabled',
  'letterEnabled',
  'quietHoursEnabled'
];
const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

async function loadSettings(userId) {
  const pool = requirePool();
  const [settingsResult, credentialResult, outboxResult] = await Promise.all([
    pool.query(`
      SELECT p.notifications_enabled,p.assignment_enabled,p.deadline_enabled,p.project_enabled,p.letter_enabled,
        p.quiet_hours_enabled,p.quiet_start::text,p.quiet_end::text,
        EXISTS(SELECT 1 FROM user_identities i WHERE i.user_id=$1 AND i.provider='kakao') AS account_linked
      FROM (SELECT $1::uuid AS user_id) current_user
      LEFT JOIN kakao_notification_preferences p ON p.user_id=current_user.user_id
    `, [userId]),
    pool.query(`
      SELECT granted_scopes,consent_granted_at,revoked_at,
        access_token_encrypted IS NOT NULL AS access_token_stored,
        refresh_token_encrypted IS NOT NULL AS refresh_token_stored,
        refresh_expires_at>now() AS refresh_token_valid
      FROM kakao_message_credentials WHERE user_id=$1
    `, [userId]),
    pool.query(`SELECT status,count(*)::int AS count FROM kakao_notification_outbox
      WHERE user_id=$1 GROUP BY status`, [userId])
  ]);

  const raw = settingsResult.rows[0];
  const credential = credentialResult.rows[0];
  const scopes = credential?.granted_scopes || [];
  const settings = {
    accountLinked: Boolean(raw.account_linked),
    messageConsentGranted: Boolean(credential?.consent_granted_at
      && !credential.revoked_at && scopes.includes('talk_message')),
    notificationsEnabled: Boolean(raw.notifications_enabled),
    assignmentEnabled: Boolean(raw.assignment_enabled),
    deadlineEnabled: Boolean(raw.deadline_enabled),
    projectEnabled: Boolean(raw.project_enabled),
    letterEnabled: Boolean(raw.letter_enabled),
    quietHoursEnabled: Boolean(raw.quiet_hours_enabled),
    quietStart: String(raw.quiet_start || '22:00').slice(0, 5),
    quietEnd: String(raw.quiet_end || '08:00').slice(0, 5)
  };
  const tokenEncryptionConfigured = hasTokenEncryptionKey();
  const sendingEnabled = process.env.KAKAO_MESSAGE_ENABLED === 'true';
  const delivery = kakaoDeliveryAvailability({
    accountLinked: settings.accountLinked,
    consentGranted: settings.messageConsentGranted,
    tokenEncryptionConfigured,
    accessTokenStored: Boolean(credential?.access_token_stored),
    refreshTokenStored: Boolean(credential?.refresh_token_stored),
    refreshTokenValid: Boolean(credential?.refresh_token_valid),
    sendingEnabled,
    notificationsEnabled: settings.notificationsEnabled
  });
  const outbox = Object.fromEntries(outboxResult.rows.map(({ status, count }) => [status, count]));

  return {
    settings,
    delivery: {
      enabled: sendingEnabled,
      available: delivery.available,
      reason: delivery.reason,
      tokenEncryptionConfigured,
      refreshTokenStored: Boolean(credential?.refresh_token_stored),
      backgroundReady: Boolean(settings.accountLinked && settings.messageConsentGranted
        && tokenEncryptionConfigured && credential?.refresh_token_stored && credential?.refresh_token_valid)
    },
    outbox
  };
}

router.get('/', async (request, response) => {
  response.set('Cache-Control', 'no-store');
  try {
    response.json(await loadSettings(request.session.userId));
  } catch (error) {
    handleDatabaseError(error, response);
  }
});

router.put('/settings', async (request, response) => {
  const body = request.body || {};
  const { quietStart, quietEnd } = body;
  if (!booleanFields.every((field) => typeof body[field] === 'boolean')
      || !timePattern.test(quietStart) || !timePattern.test(quietEnd)) {
    return response.status(400).json({ error: 'INVALID_SETTINGS', message: '알림 설정 값을 확인해 주세요.' });
  }

  try {
    await requirePool().query(`
      INSERT INTO kakao_notification_preferences(
        user_id,notifications_enabled,assignment_enabled,deadline_enabled,project_enabled,letter_enabled,
        quiet_hours_enabled,quiet_start,quiet_end,updated_at
      ) VALUES($1,$2,$3,$4,$5,$6,$7,$8::time,$9::time,now())
      ON CONFLICT(user_id) DO UPDATE SET
        notifications_enabled=EXCLUDED.notifications_enabled,
        assignment_enabled=EXCLUDED.assignment_enabled,
        deadline_enabled=EXCLUDED.deadline_enabled,
        project_enabled=EXCLUDED.project_enabled,
        letter_enabled=EXCLUDED.letter_enabled,
        quiet_hours_enabled=EXCLUDED.quiet_hours_enabled,
        quiet_start=EXCLUDED.quiet_start,
        quiet_end=EXCLUDED.quiet_end,
        updated_at=now()
    `, [
      request.session.userId,
      body.notificationsEnabled,
      body.assignmentEnabled,
      body.deadlineEnabled,
      body.projectEnabled,
      body.letterEnabled,
      body.quietHoursEnabled,
      quietStart,
      quietEnd
    ]);
    await requirePool().query(`
      UPDATE kakao_notification_outbox SET status='cancelled',reason_code='preference_disabled',updated_at=now()
      WHERE user_id=$1 AND status IN ('candidate','blocked')
        AND (NOT $2 OR NOT CASE category
          WHEN 'assignment' THEN $3
          WHEN 'deadline' THEN $4
          WHEN 'project' THEN $5
          WHEN 'letter' THEN $6
        END)
    `, [request.session.userId, body.notificationsEnabled, body.assignmentEnabled,
      body.deadlineEnabled, body.projectEnabled, body.letterEnabled]);
    response.json(await loadSettings(request.session.userId));
  } catch (error) {
    handleDatabaseError(error, response);
  }
});

router.post('/revoke-consent', async (request, response) => {
  let providerConsentRevoked = false;
  let client;
  try {
    const tokenExists = await requirePool().query(
      'SELECT 1 FROM kakao_message_credentials WHERE user_id=$1', [request.session.userId]
    );
    if (tokenExists.rowCount) {
      try {
        const accessToken = await getValidKakaoAccessToken(requirePool(), request.session.userId);
        const scopes = await getKakaoScopes(accessToken);
        const messageScope = scopes.find((scope) => scope.id === 'talk_message' && scope.agreed);
        if (messageScope?.revocable) {
          await revokeKakaoScopes(accessToken, ['talk_message']);
          providerConsentRevoked = true;
        }
      } catch {
        providerConsentRevoked = false;
      }
    }

    client = await requirePool().connect();
    await client.query('BEGIN');
    await client.query('DELETE FROM kakao_message_credentials WHERE user_id=$1', [request.session.userId]);
    await client.query(`
      UPDATE kakao_notification_preferences SET notifications_enabled=false,assignment_enabled=false,
        deadline_enabled=false,project_enabled=false,letter_enabled=false,updated_at=now()
      WHERE user_id=$1
    `, [request.session.userId]);
    await client.query(`
      UPDATE kakao_notification_outbox SET status='cancelled',reason_code='message_consent_required',updated_at=now()
      WHERE user_id=$1 AND status IN ('candidate','blocked')
    `, [request.session.userId]);
    await client.query('COMMIT');
    response.json({
      messagingDisconnected: true,
      providerConsentRevoked,
      accountLoginRemainsLinked: true
    });
  } catch (error) {
    try {
      await client?.query('ROLLBACK');
    } catch {
      // The transaction may not have started.
    }
    handleDatabaseError(error, response);
  } finally {
    client?.release();
  }
});

module.exports = router;
