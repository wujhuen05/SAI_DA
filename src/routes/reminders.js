const { timingSafeEqual } = require('node:crypto');
const { Router } = require('express');
const { requirePool } = require('../db/pool');
const { requireAuthSetup, requireAuth, handleDatabaseError } = require('../middleware/auth');
const { reminderSweep, reminderSchemaReady } = require('../reminders/sweep');
const { validTimeZone } = require('../reminders/policy');

const router = Router();

function hasValidCronAuthorization(header, secret) {
  if (typeof secret !== 'string' || secret.length < 16 || typeof header !== 'string') return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const actual = Buffer.from(header);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

router.get('/preferences', requireAuthSetup, requireAuth, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    if (!(await reminderSchemaReady(requirePool()))) {
      return res.json({ available: false, remindersEnabled: false, timeZone: 'Asia/Seoul' });
    }
    const result = await requirePool().query(`
      SELECT reminders_enabled,time_zone FROM user_reminder_preferences WHERE user_id=$1
    `, [req.session.userId]);
    res.json({
      available: true,
      remindersEnabled: result.rows[0]?.reminders_enabled ?? true,
      timeZone: result.rows[0]?.time_zone ?? 'Asia/Seoul',
    });
  } catch (error) {
    handleDatabaseError(error, res);
  }
});

router.put('/preferences', requireAuthSetup, requireAuth, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const { remindersEnabled, timeZone } = req.body || {};
  if (typeof remindersEnabled !== 'boolean' || !validTimeZone(timeZone)) {
    return res.status(400).json({
      error: 'INVALID_REMINDER_PREFERENCES',
      message: '알림 설정과 유효한 시간대를 확인해 주세요.',
    });
  }
  try {
    if (!(await reminderSchemaReady(requirePool()))) {
      return res.status(503).json({ error: 'REMINDER_SCHEMA_NOT_READY' });
    }
    const result = await requirePool().query(`
      INSERT INTO user_reminder_preferences(user_id,reminders_enabled,time_zone,updated_at)
      VALUES($1,$2,$3,now())
      ON CONFLICT(user_id) DO UPDATE SET reminders_enabled=EXCLUDED.reminders_enabled,
        time_zone=EXCLUDED.time_zone,updated_at=now()
      RETURNING reminders_enabled,time_zone
    `, [req.session.userId, remindersEnabled, timeZone]);
    res.json({ available: true, remindersEnabled: result.rows[0].reminders_enabled, timeZone: result.rows[0].time_zone });
  } catch (error) {
    handleDatabaseError(error, res);
  }
});

router.get('/sweep', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) {
    return res.status(503).json({ error: 'CRON_SECRET_REQUIRED' });
  }
  if (!hasValidCronAuthorization(req.get('authorization'), secret)) {
    return res.status(401).json({ error: 'UNAUTHORIZED' });
  }
  try {
    const result = await reminderSweep(requirePool());
    if (!result.available) return res.status(503).json({ error: 'REMINDER_SCHEMA_NOT_READY' });
    res.json({ ok: true, ...result });
  } catch (error) {
    handleDatabaseError(error, res);
  }
});

module.exports = { router, hasValidCronAuthorization };
