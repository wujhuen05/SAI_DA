const { syncRoadmapIfInstalled } = require('../roadmap/service');
const { deadlineReminderTypes, localDateKey } = require('./policy');

function eventDetails(type, row, entity) {
  const isMilestone = entity === 'milestone';
  const id = row.id;
  const dueKey = isMilestone ? row.due_epoch_text : row.due_epoch_rounded;
  const dateKey = localDateKey(row.due_at, row.time_zone);

  if (type === 'deadline_soon') {
    return {
      type: isMilestone ? 'milestone_deadline_soon' : 'deadline_soon',
      key: `${isMilestone ? 'milestone-soon' : 'deadline-soon'}:${id}:${dueKey}`,
      legacyKey: null,
      title: isMilestone ? '마일스톤 마감 24시간 전이에요' : '업무 마감 24시간 전이에요',
    };
  }
  if (type === 'deadline_today') {
    return {
      type: isMilestone ? 'milestone_deadline_today' : 'deadline_today',
      key: `${isMilestone ? 'milestone-today' : 'deadline-today'}:${id}:${dateKey}`,
      legacyKey: `${isMilestone ? 'milestone-soon' : 'deadline-soon'}:${id}:${
        isMilestone ? row.due_epoch_text : row.due_epoch_rounded
      }`,
      title: isMilestone ? '오늘 목표 마감인 마일스톤이 있어요' : '오늘 마감인 업무가 있어요',
    };
  }
  return {
    type: isMilestone ? 'milestone_overdue' : 'overdue',
    key: `${isMilestone ? 'milestone-overdue' : 'deadline-overdue'}:${id}:${dueKey}`,
    legacyKey: null,
    title: isMilestone ? '마일스톤 목표 마감이 지났어요' : '미완료 업무의 마감이 지났어요',
  };
}

function makeNotification(row, type, entity) {
  const details = eventDetails(type, row, entity);
  return {
    projectId: row.project_id,
    recipientId: row.recipient_user_id,
    eventType: details.type,
    eventKey: details.key,
    title: details.title,
    body: row.title,
    taskId: entity === 'task' ? row.id : null,
    milestoneId: entity === 'milestone' ? row.id : null,
    legacyKey: details.legacyKey,
  };
}

async function syncAutomaticMilestones(pool, projectId) {
  const rows = projectId
    ? [{ project_id: projectId }]
    : (await pool.query(`
        SELECT DISTINCT project_id FROM project_milestones
        WHERE status <> 'completed' AND completion_mode = 'automatic'
      `)).rows;
  for (const row of rows) await syncRoadmapIfInstalled(pool, row.project_id);
}

async function reminderSchemaReady(pool) {
  const result = await pool.query(`
    SELECT to_regclass('public.user_reminder_preferences') IS NOT NULL
      AND EXISTS(SELECT 1 FROM information_schema.columns
        WHERE table_schema='public' AND table_name='project_notifications'
          AND column_name='related_milestone_id') AS ready
  `);
  return Boolean(result.rows[0]?.ready);
}

async function reminderSweep(pool, { now = new Date(), projectId = null } = {}) {
  const clock = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(+clock)) throw new TypeError('A valid sweep time is required.');

  if (!(await reminderSchemaReady(pool))) {
    return { available: false, created: 0, byType: {} };
  }

  await syncAutomaticMilestones(pool, projectId);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      `saida-reminder-sweep:${projectId || 'all-projects'}`,
    ]);

    const [taskResult, milestoneResult] = await Promise.all([
      client.query(`
        SELECT t.id,t.project_id,t.title,t.due_at,
          extract(epoch FROM t.due_at)::bigint::text AS due_epoch_rounded,
          pm.user_id AS recipient_user_id,
          coalesce(pref.reminders_enabled,true) AS reminders_enabled,
          coalesce(pref.time_zone,'Asia/Seoul') AS time_zone,
          EXISTS(
            SELECT 1 FROM project_notifications old
            WHERE old.project_id=t.project_id AND old.recipient_user_id=pm.user_id
              AND old.related_task_id=t.id AND old.event_type='deadline_soon'
              AND old.event_key=('deadline-soon:'||t.id::text||':'||extract(epoch FROM t.due_at)::bigint::text)
          ) AS legacy_soon_exists
        FROM tasks t
        JOIN project_members pm ON pm.project_id=t.project_id AND pm.user_id=t.assignee_id
        LEFT JOIN user_reminder_preferences pref ON pref.user_id=pm.user_id
        WHERE ($2::uuid IS NULL OR t.project_id=$2)
          AND t.due_at <= $1::timestamptz + interval '26 hours'
          AND t.status <> 'completed'
          AND coalesce(pref.reminders_enabled,true)
          AND NOT EXISTS(SELECT 1 FROM task_submissions s WHERE s.task_id=t.id)
          AND NOT EXISTS(SELECT 1 FROM task_submission_links l WHERE l.task_id=t.id)
      `, [clock, projectId]),
      client.query(`
        SELECT m.id,m.project_id,m.title,m.due_at,
          extract(epoch FROM m.due_at)::text AS due_epoch_text,
          pm.user_id AS recipient_user_id,
          coalesce(pref.reminders_enabled,true) AS reminders_enabled,
          coalesce(pref.time_zone,'Asia/Seoul') AS time_zone,
          EXISTS(
            SELECT 1 FROM project_notifications old
            WHERE old.project_id=m.project_id AND old.recipient_user_id=pm.user_id
              AND old.event_type='milestone_deadline_soon'
              AND old.event_key=('milestone-soon:'||m.id::text||':'||extract(epoch FROM m.due_at)::text)
          ) AS legacy_soon_exists
        FROM project_milestones m
        JOIN project_members pm ON pm.project_id=m.project_id
          AND (pm.user_id=m.assignee_id OR pm.role IN ('owner','admin'))
        LEFT JOIN user_reminder_preferences pref ON pref.user_id=pm.user_id
        WHERE ($2::uuid IS NULL OR m.project_id=$2)
          AND m.due_at <= $1::timestamptz + interval '26 hours'
          AND m.status <> 'completed'
          AND coalesce(pref.reminders_enabled,true)
      `, [clock, projectId]),
    ]);

    const notifications = [];
    for (const row of taskResult.rows) {
      const types = deadlineReminderTypes({ dueAt: row.due_at, now: clock, timeZone: row.time_zone });
      for (const type of types) {
        if (type === 'deadline_today' && row.legacy_soon_exists) continue;
        notifications.push(makeNotification(row, type, 'task'));
      }
    }
    for (const row of milestoneResult.rows) {
      const types = deadlineReminderTypes({ dueAt: row.due_at, now: clock, timeZone: row.time_zone });
      for (const type of types) {
        if (type === 'deadline_today' && row.legacy_soon_exists) continue;
        notifications.push(makeNotification(row, type, 'milestone'));
      }
    }

    let insertedRows = [];
    if (notifications.length) {
      const columns = [
        'projectId', 'recipientId', 'eventType', 'eventKey', 'title', 'body',
        'taskId', 'milestoneId', 'legacyKey',
      ];
      const arrays = columns.map((column) => notifications.map((notification) => notification[column]));
      const inserted = await client.query(`
        WITH proposed AS (
          SELECT * FROM unnest(
            $1::uuid[],$2::uuid[],$3::text[],$4::text[],$5::text[],$6::text[],
            $7::uuid[],$8::uuid[],$9::text[]
          ) AS rows(project_id,recipient_user_id,event_type,event_key,title,body,
            related_task_id,related_milestone_id,legacy_event_key)
        ), added AS (
          INSERT INTO project_notifications(
            project_id,recipient_user_id,event_type,event_key,title,body,related_task_id,related_milestone_id
          )
          SELECT p.project_id,p.recipient_user_id,p.event_type,p.event_key,p.title,p.body,
            p.related_task_id,p.related_milestone_id
          FROM proposed p
          WHERE p.legacy_event_key IS NULL OR NOT EXISTS(
            SELECT 1 FROM project_notifications old
            WHERE old.project_id=p.project_id AND old.recipient_user_id=p.recipient_user_id
              AND old.event_key=p.legacy_event_key
          )
          ON CONFLICT(project_id,recipient_user_id,event_key) DO NOTHING
          RETURNING event_type
        )
        SELECT event_type,count(*)::int AS count FROM added GROUP BY event_type
      `, arrays);
      insertedRows = inserted.rows;
    }

    await client.query('COMMIT');
    return {
      available: true,
      created: insertedRows.reduce((sum, row) => sum + row.count, 0),
      byType: Object.fromEntries(insertedRows.map((row) => [row.event_type, row.count])),
    };
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { reminderSweep, reminderSchemaReady, eventDetails, makeNotification };
