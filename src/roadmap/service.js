const milestoneFields =
  'id, project_id, title, description, start_at, due_at, assignee_id, sort_order, status, completion_mode, completed_at, created_by, updated_by, created_at, updated_at, revision';

async function transaction(pool, work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function lockProject(client, projectId) {
  await client.query('SELECT id FROM projects WHERE id=$1 FOR NO KEY UPDATE', [projectId]);
}

async function audit(client, milestone, actorId, action) {
  await client.query(
    `
    INSERT INTO milestone_history(project_id,milestone_id,actor_id,action,snapshot)
    SELECT $1,$2,$3,$4,jsonb_build_object('milestone',$5::jsonb,'tasks',
      coalesce((SELECT jsonb_agg(to_jsonb(link) ORDER BY task_id) FROM milestone_tasks link
        WHERE project_id=$1 AND milestone_id=$2), '[]'::jsonb))
  `,
    [milestone.project_id, milestone.id, actorId, action, JSON.stringify(milestone)],
  );
}

async function notify(client, milestone, eventType, title) {
  const reminderSchema = await client.query(`
    SELECT EXISTS(SELECT 1 FROM information_schema.columns
      WHERE table_schema='public' AND table_name='project_notifications'
        AND column_name='related_milestone_id') AS ready
  `);
  const milestoneColumn = reminderSchema.rows[0]?.ready
    ? ',related_milestone_id'
    : '';
  const milestoneValue = reminderSchema.rows[0]?.ready ? ',$6' : '';
  const values = [
    milestone.project_id,
    eventType,
    `${eventType}:${milestone.id}:${milestone.revision}`,
    title,
    milestone.title,
  ];
  if (reminderSchema.rows[0]?.ready) values.push(milestone.id);
  await client.query(
    `
    INSERT INTO project_notifications(
      project_id,recipient_user_id,event_type,event_key,title,body${milestoneColumn}
    )
    SELECT $1,user_id,$2,$3,$4,$5${milestoneValue}
    FROM project_members WHERE project_id=$1
    ON CONFLICT(project_id,recipient_user_id,event_key) DO NOTHING
  `,
    values,
  );
}

function readyToComplete(tasks) {
  return tasks.every((task) => !task.required || task.satisfied);
}

async function syncRoadmap(pool, projectId) {
  // Most projects have no automatic milestones. Avoid a transaction and project lock on those reads.
  const automatic = await pool.query(
    `
    SELECT 1 FROM project_milestones WHERE project_id=$1 AND status<>'completed' AND completion_mode='automatic' LIMIT 1
  `,
    [projectId],
  );
  if (automatic.rowCount) {
    await transaction(pool, async (client) => {
      await lockProject(client, projectId);
      await client.query(
        `
        SELECT t.id FROM tasks t JOIN milestone_tasks link ON link.task_id=t.id
        JOIN project_milestones m ON m.id=link.milestone_id
        WHERE m.project_id=$1 AND m.status<>'completed' AND m.completion_mode='automatic' AND link.required
        ORDER BY t.id FOR NO KEY UPDATE OF t
      `,
        [projectId],
      );
      const { rows } = await client.query(
        `
        UPDATE project_milestones m
        SET status='completed', completed_at=now(), updated_at=now(), updated_by=NULL, revision=revision+1
        WHERE project_id=$1 AND status<>'completed' AND completion_mode='automatic'
          AND EXISTS(SELECT 1 FROM milestone_tasks WHERE milestone_id=m.id AND required)
          AND NOT EXISTS(SELECT 1 FROM milestone_task_progress WHERE milestone_id=m.id AND required AND NOT satisfied)
        RETURNING ${milestoneFields}
      `,
        [projectId],
      );
      for (const milestone of rows) {
        await audit(client, milestone, null, 'auto_completed');
        await notify(client, milestone, 'milestone_completed', '마일스톤을 완료했습니다');
      }
    });
  }
}

async function syncRoadmapIfInstalled(pool, projectId) {
  try {
    await syncRoadmap(pool, projectId);
  } catch (error) {
    // Allow the existing dashboard and notifications to work while the additive migration rolls out.
    if (error.code !== '42P01') throw error;
  }
}

async function getRoadmap(pool, projectId) {
  const { rows } = await pool.query(
    `
    SELECT m.*, u.display_name AS assignee_name, creator.display_name AS creator_name,
      editor.display_name AS editor_name, now() AS server_now,
      coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.due_at,p.task_id)
        FROM milestone_task_progress p WHERE p.project_id=m.project_id AND p.milestone_id=m.id), '[]'::jsonb) AS tasks
    FROM project_milestones m
    LEFT JOIN users u ON u.id=m.assignee_id
    LEFT JOIN users creator ON creator.id=m.created_by
    LEFT JOIN users editor ON editor.id=m.updated_by
    WHERE m.project_id=$1 ORDER BY m.sort_order,m.due_at,m.id
  `,
    [projectId],
  );

  const now = rows[0]?.server_now;
  const milestones = rows.map((milestone) => {
    const { server_now, ...data } = milestone;
    const tasks = data.tasks.map((task) => ({
      ...task,
      submission_state: task.submitted
        ? task.is_late
          ? 'late_submitted'
          : 'submitted'
        : Date.parse(task.due_at) <= +server_now
          ? 'overdue'
          : Date.parse(task.due_at) - +server_now <= 86_400_000
            ? 'deadline_soon'
            : 'not_submitted',
    }));
    const effectiveStatus =
      data.status === 'completed'
        ? 'completed'
        : +data.due_at <= +server_now
          ? 'delayed'
          : data.status === 'in_progress' ||
              tasks.some((task) => task.status !== 'not_started' || task.submitted)
            ? 'in_progress'
            : 'planned';
    return {
      ...data,
      tasks,
      effectiveStatus,
      completionReady: readyToComplete(tasks),
      requiredCount: tasks.filter((task) => task.required).length,
      satisfiedCount: tasks.filter((task) => task.required && task.satisfied).length,
    };
  });
  const compact = ({ id, title, due_at, start_at, effectiveStatus }) => ({
    id,
    title,
    due_at,
    start_at,
    effectiveStatus,
  });
  const completed = milestones.filter((item) => item.effectiveStatus === 'completed').length;
  const upcoming = milestones
    .filter((item) => item.effectiveStatus !== 'completed' && +item.due_at > +now)
    .sort((a, b) => a.due_at - b.due_at);
  const inProgress = milestones.filter((item) => item.effectiveStatus === 'in_progress');
  const delayed = milestones.filter((item) => item.effectiveStatus === 'delayed');
  const next = upcoming
    .filter((item) => item.effectiveStatus === 'planned')
    .sort((a, b) => (a.start_at || a.due_at) - (b.start_at || b.due_at))[0];
  return {
    milestones,
    summary: {
      total: milestones.length,
      completed,
      progress: milestones.length ? Math.round((100 * completed) / milestones.length) : 0,
      current: inProgress.slice(0, 2).map(compact),
      currentCount: inProgress.length,
      next: next ? compact(next) : null,
      nearest: upcoming[0] ? compact(upcoming[0]) : null,
      delayed: delayed.slice(0, 2).map(compact),
      delayedCount: delayed.length,
    },
  };
}

module.exports = {
  milestoneFields,
  transaction,
  lockProject,
  audit,
  notify,
  readyToComplete,
  syncRoadmap,
  syncRoadmapIfInstalled,
  getRoadmap,
};
