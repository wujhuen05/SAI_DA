const { getValidKakaoAccessToken, hasTokenEncryptionKey } = require('./kakao-credentials');
const { createKakaoMessageAdapter } = require('./kakao-message-adapter');
const { isQuietHours } = require('./kakao-notification-policy');

function categoryEnabled(row) {
  return Boolean(row.notifications_enabled && row[`${row.category}_enabled`]);
}

function safeErrorCode(error) {
  return typeof error?.code === 'string' && /^KAKAO_[A-Z_]+$/.test(error.code)
    ? error.code
    : 'KAKAO_MESSAGE_SEND_FAILED';
}

async function dispatchKakaoCandidate(pool, outboxId, {
  adapter = createKakaoMessageAdapter(),
  getAccessToken = (userId) => getValidKakaoAccessToken(pool, userId),
  now = new Date()
} = {}) {
  if (process.env.KAKAO_MESSAGE_ENABLED !== 'true') {
    return { status: 'held', reason: 'sending_disabled' };
  }
  if (!hasTokenEncryptionKey()) {
    return { status: 'held', reason: 'token_encryption_not_configured' };
  }

  const found = await pool.query(`
    SELECT o.id,o.user_id,o.category,o.status,
      p.notifications_enabled,p.assignment_enabled,p.deadline_enabled,p.project_enabled,p.letter_enabled,
      p.quiet_hours_enabled,p.quiet_start,p.quiet_end,
      EXISTS(SELECT 1 FROM user_identities i WHERE i.user_id=o.user_id AND i.provider='kakao') AS account_linked,
      EXISTS(SELECT 1 FROM kakao_message_credentials c WHERE c.user_id=o.user_id
        AND c.revoked_at IS NULL AND c.consent_granted_at IS NOT NULL
        AND 'talk_message'=ANY(c.granted_scopes)) AS consent_granted,
      EXISTS(SELECT 1 FROM kakao_message_credentials c WHERE c.user_id=o.user_id
        AND c.refresh_token_encrypted IS NOT NULL AND c.refresh_expires_at>now()) AS refresh_token_ready
    FROM kakao_notification_outbox o
    LEFT JOIN kakao_notification_preferences p ON p.user_id=o.user_id
    WHERE o.id=$1
  `, [outboxId]);
  const candidate = found.rows[0];
  if (!candidate) return { status: 'not_found' };
  if (candidate.status !== 'candidate') return { status: candidate.status };
  if (!categoryEnabled(candidate)) {
    await pool.query(`UPDATE kakao_notification_outbox SET status='cancelled',
      reason_code='preference_disabled',updated_at=now() WHERE id=$1 AND status='candidate'`, [outboxId]);
    return { status: 'cancelled', reason: 'preference_disabled' };
  }
  if (isQuietHours({
    enabled: candidate.quiet_hours_enabled,
    start: String(candidate.quiet_start || '').slice(0, 5),
    end: String(candidate.quiet_end || '').slice(0, 5)
  }, now)) {
    return { status: 'held', reason: 'quiet_hours' };
  }
  if (!candidate.account_linked) {
    await pool.query(`UPDATE kakao_notification_outbox SET status='blocked',
      reason_code='account_not_linked',updated_at=now() WHERE id=$1 AND status='candidate'`, [outboxId]);
    return { status: 'blocked', reason: 'account_not_linked' };
  }
  if (!candidate.consent_granted) {
    await pool.query(`UPDATE kakao_notification_outbox SET status='blocked',
      reason_code='message_consent_required',updated_at=now() WHERE id=$1 AND status='candidate'`, [outboxId]);
    return { status: 'blocked', reason: 'message_consent_required' };
  }
  if (!candidate.refresh_token_ready) {
    await pool.query(`UPDATE kakao_notification_outbox SET status='blocked',
      reason_code='token_refresh_required',updated_at=now() WHERE id=$1 AND status='candidate'`, [outboxId]);
    return { status: 'blocked', reason: 'token_refresh_required' };
  }

  const claimed = await pool.query(`
    UPDATE kakao_notification_outbox o SET status='sending',attempt_count=attempt_count+1,updated_at=now()
    WHERE id=$1 AND status='candidate'
      AND EXISTS(SELECT 1 FROM kakao_notification_preferences p WHERE p.user_id=o.user_id
        AND p.notifications_enabled AND CASE o.category
          WHEN 'assignment' THEN p.assignment_enabled
          WHEN 'deadline' THEN p.deadline_enabled
          WHEN 'project' THEN p.project_enabled
          WHEN 'letter' THEN p.letter_enabled
        END)
    RETURNING user_id,category
  `, [outboxId]);
  if (!claimed.rowCount) return { status: 'not_claimed' };

  try {
    const accessToken = await getAccessToken(candidate.user_id);
    const credentials = await pool.query(
      'SELECT granted_scopes FROM kakao_message_credentials WHERE user_id=$1 AND revoked_at IS NULL',
      [candidate.user_id]
    );
    await adapter.sendToMe({
      accessToken,
      scopes: credentials.rows[0]?.granted_scopes || [],
      category: candidate.category
    });
    await pool.query(`UPDATE kakao_notification_outbox SET status='sent',sent_at=now(),updated_at=now()
      WHERE id=$1 AND status='sending'`, [outboxId]);
    return { status: 'sent' };
  } catch (error) {
    const errorCode = safeErrorCode(error);
    await pool.query(`UPDATE kakao_notification_outbox SET status='failed',last_error_code=$2,updated_at=now()
      WHERE id=$1 AND status='sending'`, [outboxId, errorCode]);
    return { status: 'failed', reason: errorCode };
  }
}

module.exports = { dispatchKakaoCandidate, safeErrorCode };
