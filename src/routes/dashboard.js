const { reminderSweep, reminderSchemaReady } = require('../reminders/sweep');
const { Router } = require('express');
const { requirePool } = require('../db/pool');
const { requireAuthSetup, requireAuth, projectIdParam, handleDatabaseError } = require('../middleware/auth');

const router = Router();
router.use(requireAuthSetup, requireAuth);
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function assertProjectMember(pool, projectId, userId) {
  const result = await pool.query('SELECT 1 FROM project_members WHERE project_id=$1 AND user_id=$2', [projectId, userId]);
  return result.rowCount > 0;
}

const submissionsCte = `
  WITH submission_rows AS (
    SELECT task_id,submitted_at,is_late FROM task_submissions
    UNION ALL
    SELECT task_id,submitted_at,is_late FROM task_submission_links
  ), submission_rollup AS (
    SELECT task_id,count(*)::int AS submission_count,max(submitted_at) AS latest_submission_at,
      (array_agg(is_late ORDER BY submitted_at DESC))[1] AS latest_submission_late
    FROM submission_rows GROUP BY task_id
  )`;

router.get('/:projectId/dashboard', projectIdParam, async (req, res) => {
  try {
    const pool = requirePool();
    const projectId = req.params.projectId;
    const userId = req.session.userId;
    if (!(await assertProjectMember(pool, projectId, userId))) return res.status(404).json({ error: 'PROJECT_NOT_FOUND', message: '프로젝트를 찾을 수 없습니다.' });

    const reminderStatus = await reminderSweep(pool, { projectId });
    const reminderTimeZone = reminderStatus.available
      ? "coalesce(pref.time_zone,'Asia/Seoul')"
      : "'Asia/Seoul'";
    const reminderPreferenceJoin = reminderStatus.available
      ? 'LEFT JOIN user_reminder_preferences pref ON pref.user_id=t.assignee_id'
      : '';
    const milestoneNotificationColumn = reminderStatus.available
      ? 'related_milestone_id'
      : 'NULL::uuid AS related_milestone_id';
    if (req.query.view === 'home') {
      const [focus, recent] = await Promise.all([
        pool.query(`WITH my_work AS (
          SELECT t.id,t.title,t.status,t.due_at FROM tasks t
          WHERE t.project_id=$1 AND t.assignee_id=$2
        ) SELECT
          (SELECT count(*)::int FROM tasks WHERE project_id=$1) AS project_total,
          count(*) FILTER (WHERE status<>'completed')::int AS open_tasks,
          count(*) FILTER (WHERE status='in_progress')::int AS in_progress,
          count(*) FILTER (WHERE status<>'completed' AND due_at>now() AND due_at<=now()+interval '24 hours')::int AS deadline_soon,
          coalesce((SELECT json_agg(focus) FROM (
            SELECT * FROM my_work WHERE status<>'completed' ORDER BY due_at NULLS LAST,id LIMIT 5
          ) focus),'[]'::json) AS tasks
        FROM my_work`, [projectId, userId]),
        pool.query(`SELECT * FROM (
          SELECT id,event_type,title,body,related_task_id,${milestoneNotificationColumn},created_at,read_at
          FROM project_notifications WHERE project_id=$1 AND recipient_user_id=$2
          ORDER BY created_at DESC,id DESC LIMIT 15
        ) recent ORDER BY (read_at IS NULL) DESC,created_at DESC,id DESC LIMIT 3`, [projectId,userId]),
      ]);
      return res.json({ ...focus.rows[0], notifications: recent.rows });
    }
    const [summaryResult, taskResult, myTaskResult, recordResult, decisionResult, teamResult, speakerResult, clockResult, notificationResult, unreadResult] = await Promise.all([
      pool.query(`${submissionsCte}, clock AS (SELECT now() AS server_now)
        SELECT count(*)::int AS total,
          count(*) FILTER(WHERE t.status='in_progress')::int AS in_progress,
          count(*) FILTER(WHERE t.status='completed')::int AS completed,
          count(*) FILTER(WHERE coalesce(s.submission_count,0)>0)::int AS submitted,
          count(*) FILTER(WHERE coalesce(s.submission_count,0)=0)::int AS not_submitted,
          count(*) FILTER(WHERE t.status<>'completed' AND t.assignee_id IS NOT NULL
            AND coalesce(s.submission_count,0)=0 AND t.due_at>c.server_now
            AND (t.due_at AT TIME ZONE ${reminderTimeZone})::date
              <> (c.server_now AT TIME ZONE ${reminderTimeZone})::date
            AND t.due_at<=c.server_now+interval '24 hours')::int AS deadline_soon,
          count(*) FILTER(WHERE t.status<>'completed' AND t.assignee_id IS NOT NULL
            AND coalesce(s.submission_count,0)=0 AND t.due_at>c.server_now
            AND (t.due_at AT TIME ZONE ${reminderTimeZone})::date
              = (c.server_now AT TIME ZONE ${reminderTimeZone})::date)::int AS deadline_today,
          count(*) FILTER(WHERE t.status<>'completed' AND t.assignee_id IS NOT NULL
            AND coalesce(s.submission_count,0)=0 AND t.due_at<=c.server_now)::int AS overdue,
          count(*) FILTER(WHERE coalesce(s.latest_submission_late,false))::int AS late_submitted
        FROM tasks t CROSS JOIN clock c LEFT JOIN submission_rollup s ON s.task_id=t.id
        ${reminderPreferenceJoin} WHERE t.project_id=$1`, [projectId]),
      pool.query(`${submissionsCte}, clock AS (SELECT now() AS server_now)
        SELECT t.id,t.title,t.status,t.assignee_id,u.display_name AS assignee_name,t.due_at,t.updated_at,
          coalesce(s.submission_count,0)::int AS submission_count,s.latest_submission_at,s.latest_submission_late,
          c.server_now,floor(extract(epoch FROM (t.due_at-c.server_now)))::bigint AS seconds_to_due,
          CASE WHEN coalesce(s.submission_count,0)>0 THEN CASE WHEN s.latest_submission_late THEN 'late_submitted' ELSE 'submitted' END
            WHEN t.status='completed' THEN 'not_submitted'
            WHEN t.due_at<=c.server_now THEN 'overdue'
            WHEN (t.due_at AT TIME ZONE ${reminderTimeZone})::date
              = (c.server_now AT TIME ZONE ${reminderTimeZone})::date THEN 'deadline_today'
            WHEN t.due_at<=c.server_now+interval '24 hours' THEN 'deadline_soon' ELSE 'not_submitted' END AS submission_state
        FROM tasks t CROSS JOIN clock c LEFT JOIN submission_rollup s ON s.task_id=t.id
        LEFT JOIN users u ON u.id=t.assignee_id
        ${reminderPreferenceJoin} WHERE t.project_id=$1
        ORDER BY CASE WHEN coalesce(s.submission_count,0)=0 AND t.due_at<c.server_now THEN 0
          WHEN coalesce(s.submission_count,0)=0 THEN 1 ELSE 2 END,t.due_at LIMIT 20`, [projectId]),
      pool.query(`${submissionsCte}, clock AS (SELECT now() AS server_now)
        SELECT t.id,t.title,t.status,t.assignee_id,u.display_name AS assignee_name,t.due_at,t.updated_at,
          coalesce(s.submission_count,0)::int AS submission_count,s.latest_submission_at,s.latest_submission_late,
          c.server_now,floor(extract(epoch FROM (t.due_at-c.server_now)))::bigint AS seconds_to_due,
          CASE WHEN coalesce(s.submission_count,0)>0 THEN CASE WHEN s.latest_submission_late THEN 'late_submitted' ELSE 'submitted' END
            WHEN t.status='completed' THEN 'not_submitted'
            WHEN t.due_at<=c.server_now THEN 'overdue'
            WHEN (t.due_at AT TIME ZONE ${reminderTimeZone})::date
              = (c.server_now AT TIME ZONE ${reminderTimeZone})::date THEN 'deadline_today'
            WHEN t.due_at<=c.server_now+interval '24 hours' THEN 'deadline_soon' ELSE 'not_submitted' END AS submission_state
        FROM tasks t CROSS JOIN clock c LEFT JOIN submission_rollup s ON s.task_id=t.id
        LEFT JOIN users u ON u.id=t.assignee_id
        ${reminderPreferenceJoin} WHERE t.project_id=$1 AND t.assignee_id=$2
        ORDER BY CASE WHEN coalesce(s.submission_count,0)=0 AND t.due_at<c.server_now THEN 0
          WHEN coalesce(s.submission_count,0)=0 THEN 1 ELSE 2 END,t.due_at LIMIT 8`, [projectId,userId]),
      pool.query(`SELECT id::text,original_name,created_at,status,'stored_record' AS source_kind
          FROM collaboration_records WHERE project_id=$1
        UNION ALL
        SELECT id::text,original_name,created_at,status,'analysis_draft' AS source_kind
          FROM record_analysis_drafts WHERE project_id=$1
        ORDER BY created_at DESC LIMIT 6`, [projectId]),
      pool.query(`SELECT i.id,i.title,i.details,i.reviewed_at,u.display_name AS reviewer_name,d.original_name
        FROM record_analysis_items i JOIN record_analysis_drafts d ON d.id=i.draft_id AND d.project_id=i.project_id
        LEFT JOIN users u ON u.id=i.reviewed_by
        WHERE i.project_id=$1 AND i.category='decision' AND i.status='approved'
        ORDER BY i.reviewed_at DESC NULLS LAST LIMIT 6`, [projectId]),
      pool.query(`SELECT u.id,u.display_name,pm.role,
          (SELECT count(*)::int FROM tasks t WHERE t.project_id=$1 AND t.assignee_id=u.id) AS tasks_assigned,
          (SELECT count(*)::int FROM tasks t WHERE t.project_id=$1 AND t.assignee_id=u.id AND t.status='completed') AS tasks_completed,
          (SELECT count(*)::int FROM (
            SELECT s.id FROM task_submissions s JOIN tasks t ON t.id=s.task_id WHERE t.project_id=$1 AND s.submitted_by=u.id
            UNION ALL SELECT l.id FROM task_submission_links l JOIN tasks t ON t.id=l.task_id WHERE t.project_id=$1 AND l.submitted_by=u.id
          ) submitted) AS submissions,
          (SELECT count(*)::int FROM (
            SELECT s.id FROM task_submissions s JOIN tasks t ON t.id=s.task_id WHERE t.project_id=$1 AND s.submitted_by=u.id AND s.is_late
            UNION ALL SELECT l.id FROM task_submission_links l JOIN tasks t ON t.id=l.task_id WHERE t.project_id=$1 AND l.submitted_by=u.id AND l.is_late
          ) late) AS late_submissions,
          (SELECT count(*)::int FROM record_analysis_items i WHERE i.project_id=$1 AND i.category='decision' AND i.status='approved' AND i.reviewed_by=u.id) AS decision_approvals,
          (SELECT coalesce(json_agg(x),'[]'::json) FROM (
            SELECT t.id,t.title,t.status,t.due_at FROM tasks t WHERE t.project_id=$1 AND t.assignee_id=u.id ORDER BY t.updated_at DESC LIMIT 3
          ) x) AS task_evidence,
          (SELECT coalesce(json_agg(x),'[]'::json) FROM (
            SELECT t.title,s.original_name AS evidence,s.submitted_at,s.is_late,'file' AS kind FROM task_submissions s JOIN tasks t ON t.id=s.task_id
              WHERE t.project_id=$1 AND s.submitted_by=u.id
            UNION ALL
            SELECT t.title,'외부 공유 링크 제출' AS evidence,l.submitted_at,l.is_late,'link' AS kind FROM task_submission_links l JOIN tasks t ON t.id=l.task_id
              WHERE t.project_id=$1 AND l.submitted_by=u.id
            ORDER BY submitted_at DESC LIMIT 3
          ) x) AS submission_evidence,
          (SELECT coalesce(json_agg(x),'[]'::json) FROM (
            SELECT i.title,d.original_name,i.reviewed_at FROM record_analysis_items i JOIN record_analysis_drafts d ON d.id=i.draft_id
            WHERE i.project_id=$1 AND i.category='decision' AND i.status='approved' AND i.reviewed_by=u.id ORDER BY i.reviewed_at DESC LIMIT 3
          ) x) AS decision_evidence
        FROM project_members pm JOIN users u ON u.id=pm.user_id WHERE pm.project_id=$1
        ORDER BY CASE pm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END,u.display_name`, [projectId]),
      pool.query(`WITH ranked AS (
          SELECT cm.speaker,cr.original_name,cm.occurred_at,
            row_number() OVER(PARTITION BY cm.speaker ORDER BY cm.occurred_at DESC NULLS LAST,cm.id DESC) AS rn
          FROM collaboration_messages cm JOIN collaboration_records cr ON cr.id=cm.record_id
          WHERE cr.project_id=$1 AND nullif(trim(cm.speaker),'') IS NOT NULL
        ) SELECT speaker,count(*)::int AS message_count,max(occurred_at) AS last_seen,
            coalesce(json_agg(json_build_object('recordName',original_name,'occurredAt',occurred_at)) FILTER(WHERE rn<=2),'[]'::json) AS evidence
          FROM ranked GROUP BY speaker ORDER BY max(occurred_at) DESC NULLS LAST LIMIT 12`, [projectId]),
      pool.query('SELECT now() AS server_now'),
      pool.query(`SELECT id,event_type,title,body,related_task_id,${milestoneNotificationColumn},created_at,read_at
        FROM project_notifications WHERE project_id=$1 AND recipient_user_id=$2
        ORDER BY created_at DESC LIMIT 30`, [projectId,userId]),
      pool.query('SELECT count(*)::int AS count FROM project_notifications WHERE project_id=$1 AND recipient_user_id=$2 AND read_at IS NULL',[projectId,userId])
    ]);
    res.json({
      serverNow: clockResult.rows[0].server_now,
      summary: summaryResult.rows[0],
      tasks: taskResult.rows,
      myTasks: myTaskResult.rows,
      recentRecords: recordResult.rows,
      recentDecisions: decisionResult.rows,
      members: teamResult.rows.map(member => ({
        ...member,
        evidenceState: Number(member.tasks_assigned)+Number(member.submissions)+Number(member.decision_approvals)>0 ? 'observed' : 'insufficient',
        taskEvidence: member.task_evidence || [],
        submissionEvidence: member.submission_evidence || [],
        decisionEvidence: member.decision_evidence || []
      })),
      recordSpeakerActivity: speakerResult.rows,
      notifications: notificationResult.rows,
      unreadNotificationCount: unreadResult.rows[0].count
    });
  } catch (error) { handleDatabaseError(error, res); }
});

router.get('/:projectId/notifications', projectIdParam, async (req, res) => {
  try {
    const pool = requirePool();
    if (!(await assertProjectMember(pool, req.params.projectId, req.session.userId))) return res.status(404).json({ error: 'PROJECT_NOT_FOUND' });
    const reminderStatus = await reminderSweep(pool, { projectId: req.params.projectId });
    const milestoneNotificationColumn = reminderStatus.available
      ? 'related_milestone_id'
      : 'NULL::uuid AS related_milestone_id';
    const requestedPage = req.query.page;
    const page = requestedPage === undefined ? null : Number(requestedPage);
    if (requestedPage !== undefined && (typeof requestedPage !== 'string' || !/^\d+$/.test(requestedPage)
      || !Number.isSafeInteger(page) || page > Math.floor(Number.MAX_SAFE_INTEGER / 50))) {
      return res.status(400).json({ error: 'INVALID_PAGE' });
    }
    const limit = page === null ? 100 : 51;
    const offset = page === null ? 0 : page * 50;
    const [result,unread] = await Promise.all([
      pool.query(`SELECT id,event_type,title,body,related_task_id,${milestoneNotificationColumn},created_at,read_at
        FROM project_notifications WHERE project_id=$1 AND recipient_user_id=$2 ORDER BY created_at DESC,id DESC LIMIT $3 OFFSET $4`, [req.params.projectId,req.session.userId,limit,offset]),
      pool.query('SELECT count(*)::int AS count FROM project_notifications WHERE project_id=$1 AND recipient_user_id=$2 AND read_at IS NULL',[req.params.projectId,req.session.userId])
    ]);
    res.json({ notifications: page === null ? result.rows : result.rows.slice(0, 50),
      unreadCount: unread.rows[0].count, ...(page === null ? {} : { hasMore: result.rows.length > 50 }) });
  } catch (error) { handleDatabaseError(error, res); }
});

router.patch('/:projectId/notifications/:notificationId/read', projectIdParam, async (req, res) => {
  if (!uuidPattern.test(req.params.notificationId)) return res.status(404).json({ error: 'NOTIFICATION_NOT_FOUND' });
  try {
    const pool = requirePool();
    if (!(await assertProjectMember(pool, req.params.projectId, req.session.userId))) return res.status(404).json({ error: 'PROJECT_NOT_FOUND' });
    const milestoneNotificationColumn = await reminderSchemaReady(pool)
      ? 'related_milestone_id'
      : 'NULL::uuid AS related_milestone_id';
    const result = await pool.query(`UPDATE project_notifications SET read_at=coalesce(read_at,now())
      WHERE id=$1 AND project_id=$2 AND recipient_user_id=$3
      RETURNING id,event_type,title,body,related_task_id,${milestoneNotificationColumn},created_at,read_at`, [req.params.notificationId,req.params.projectId,req.session.userId]);
    if (!result.rowCount) return res.status(404).json({ error: 'NOTIFICATION_NOT_FOUND' });
    res.json({ notification: result.rows[0] });
  } catch (error) { handleDatabaseError(error, res); }
});

module.exports = router;
