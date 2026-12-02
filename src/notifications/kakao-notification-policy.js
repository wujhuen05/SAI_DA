const eventCategories = {
  task_assigned: 'assignment',
  deadline_soon: 'deadline',
  overdue: 'deadline',
  milestone_deadline_soon: 'deadline',
  milestone_overdue: 'deadline',
  milestone_completed: 'project',
  milestone_schedule_changed: 'project',
  new_letter: 'letter'
};

function categoryForEvent(eventType) {
  return eventCategories[eventType] || null;
}

function categoryPreferenceEnabled(settings, category) {
  return Boolean(settings?.notifications_enabled && settings?.[`${category}_enabled`]);
}

function kakaoDeliveryAvailability({
  accountLinked,
  consentGranted,
  tokenEncryptionConfigured,
  accessTokenStored,
  refreshTokenStored,
  refreshTokenValid,
  sendingEnabled,
  notificationsEnabled
}) {
  if (!accountLinked) return { available: false, reason: 'account_not_linked' };
  if (!consentGranted) return { available: false, reason: 'message_consent_required' };
  if (!tokenEncryptionConfigured) return { available: false, reason: 'token_encryption_not_configured' };
  if (!accessTokenStored || !refreshTokenStored) return { available: false, reason: 'refresh_token_required' };
  if (!refreshTokenValid) return { available: false, reason: 'refresh_token_expired' };
  if (!notificationsEnabled) return { available: false, reason: 'notifications_disabled' };
  if (!sendingEnabled) return { available: false, reason: 'sending_disabled' };
  return { available: true, reason: null };
}

function isQuietHours({ enabled, start, end, timeZone = 'Asia/Seoul' }, now = new Date()) {
  if (!enabled || !start || !end || start === end) return false;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(now);
  const current = Number(parts.find((part) => part.type === 'hour').value) * 60
    + Number(parts.find((part) => part.type === 'minute').value);
  const [startHour, startMinute] = start.split(':').map(Number);
  const [endHour, endMinute] = end.split(':').map(Number);
  const quietStart = startHour * 60 + startMinute;
  const quietEnd = endHour * 60 + endMinute;
  return quietStart < quietEnd
    ? current >= quietStart && current < quietEnd
    : current >= quietStart || current < quietEnd;
}

module.exports = {
  categoryForEvent,
  categoryPreferenceEnabled,
  kakaoDeliveryAvailability,
  isQuietHours
};
