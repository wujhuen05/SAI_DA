const { Router } = require('express');
const { requirePool } = require('../db/pool');
const {
  requireAuthSetup,
  requireAuth,
  projectIdParam,
  handleDatabaseError,
} = require('../middleware/auth');
const {
  milestoneFields,
  transaction,
  lockProject,
  audit,
  notify,
  readyToComplete,
  getRoadmap,
} = require('../roadmap/service');
const { reminderSweep } = require('../reminders/sweep');

const router = Router();
const base = '/:projectId/roadmap';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const statuses = ['planned', 'in_progress', 'completed'];

class RoadmapError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function invalid() {
  return new RoadmapError(400, 'INVALID_MILESTONE', '이름, 날짜, 순서와 연결 업무를 확인해 주세요.');
}

function validateDate(value) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(value) ||
    !Number.isFinite(Date.parse(value))
  )
    throw invalid();
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  if (year < 1000 || new Date(Date.UTC(year, month - 1, day)).getUTCMonth() !== month - 1)
    throw invalid();
  return new Date(value).toISOString();
}

function validate(body) {
  const {
    title,
    description = '',
    startAt = null,
    dueAt,
    assigneeId = null,
    order = null,
    status = 'planned',
    completionMode = 'manual',
    tasks = [],
  } = body;
  if (
    typeof title !== 'string' ||
    !title.trim() ||
    title.trim().length > 160 ||
    typeof description !== 'string' ||
    description.length > 5000 ||
    !statuses.includes(status) ||
    !['manual', 'automatic'].includes(completionMode) ||
    (assigneeId !== null && (typeof assigneeId !== 'string' || !uuid.test(assigneeId))) ||
    (order !== null && (!Number.isInteger(order) || order < 1 || order > 1_000_000)) ||
    !Array.isArray(tasks) ||
    tasks.length > 200
  )
    throw invalid();
  const start = startAt === null ? null : validateDate(startAt);
  const due = validateDate(dueAt);
  if (start && start > due) throw invalid();
  const seen = new Set();
  for (const task of tasks) {
    if (
      !task ||
      typeof task.id !== 'string' ||
      !uuid.test(task.id) ||
      seen.has(task.id.toLowerCase()) ||
      typeof task.required !== 'boolean' ||
      typeof task.submissionRequired !== 'boolean' ||
      (!task.required && task.submissionRequired)
    )
      throw invalid();
    seen.add(task.id.toLowerCase());
  }
  return {
    title: title.trim(),
    description: description.trim(),
    start,
    due,
    assigneeId,
    order,
    status,
    completionMode,
    tasks,
  };
}

function handler(write, action) {
  return [
    requireAuthSetup,
    requireAuth,
    projectIdParam,
    async (req, res) => {
      const projectId = req.params.projectId;
      const userId = req.session.userId;
      const milestoneId = req.params.milestoneId || null;
      try {
        const pool = requirePool();
        const {
          rows: [member],
        } = await pool.query('SELECT role FROM project_members WHERE project_id=$1 AND user_id=$2', [
          projectId,
          userId,
        ]);
        if (!member) throw new RoadmapError(404, 'PROJECT_NOT_FOUND', '프로젝트를 찾을 수 없습니다.');
        if (write && !['owner', 'admin'].includes(member.role)) {
          throw new RoadmapError(403, 'FORBIDDEN', '로드맵은 프로젝트 관리자만 변경할 수 있습니다.');
        }
        if (milestoneId && !uuid.test(milestoneId))
          throw new RoadmapError(404, 'MILESTONE_NOT_FOUND', '마일스톤을 찾을 수 없습니다.');
        res.set('Cache-Control', 'no-store');
        await action(req, res, { pool, projectId, userId, milestoneId });
      } catch (error) {
        if (error instanceof RoadmapError)
          return res.status(error.status).json({ error: error.code, message: error.message });
        handleDatabaseError(error, res);
      }
    },
  ];
}

async function findMilestone(client, projectId, milestoneId) {
  const {
    rows: [milestone],
  } = await client.query('SELECT * FROM project_milestones WHERE project_id=$1 AND id=$2', [
    projectId,
    milestoneId,
  ]);
  if (!milestone) throw new RoadmapError(404, 'MILESTONE_NOT_FOUND', '마일스톤을 찾을 수 없습니다.');
  return milestone;
}

function checkRevision(body, current) {
  if (body?.revision !== current.revision) {
    throw new RoadmapError(
      409,
      'MILESTONE_CHANGED',
      '일정이 다른 곳에서 변경됐습니다. 새로고침 후 다시 시도해 주세요.',
    );
  }
}

async function save(req, res, { pool, projectId, userId, milestoneId }) {
  const result = await transaction(pool, async (client) => {
    await lockProject(client, projectId);
    const previous = milestoneId ? await findMilestone(client, projectId, milestoneId) : null;
    let defaults = {};
    if (previous) {
      checkRevision(req.body, previous);
      const { rows } = await client.query(
        `
        SELECT task_id AS id, required, submission_required AS "submissionRequired"
        FROM milestone_tasks WHERE project_id=$1 AND milestone_id=$2
      `,
        [projectId, milestoneId],
      );
      defaults = {
        title: previous.title,
        description: previous.description,
        startAt: previous.start_at?.toISOString() ?? null,
        dueAt: previous.due_at.toISOString(),
        assigneeId: previous.assignee_id,
        order: previous.sort_order,
        status: previous.status,
        completionMode: previous.completion_mode,
        tasks: rows,
      };
    }
    const data = validate({ ...defaults, ...req.body });
    if (
      data.assigneeId &&
      !(
        await client.query('SELECT 1 FROM project_members WHERE project_id=$1 AND user_id=$2', [
          projectId,
          data.assigneeId,
        ])
      ).rowCount
    ) {
      throw invalid();
    }
    if (data.tasks.length) {
      const { rows } = await client.query(
        `
        SELECT t.id, link.milestone_id FROM tasks t LEFT JOIN milestone_tasks link ON link.task_id=t.id
        WHERE t.project_id=$1 AND t.id=ANY($2::uuid[]) ORDER BY t.id FOR NO KEY UPDATE OF t
      `,
        [projectId, data.tasks.map(({ id }) => id)],
      );
      if (rows.length !== data.tasks.length) throw invalid();
      if (rows.some((task) => task.milestone_id && task.milestone_id !== previous?.id)) {
        throw new RoadmapError(
          409,
          'TASK_ALREADY_LINKED',
          '다른 마일스톤에 연결된 업무가 있어요. 기존 연결을 해제한 뒤 다시 시도해 주세요.',
        );
      }
    }
    const order =
      data.order ??
      (
        await client.query(
          'SELECT least(coalesce(max(sort_order), 0)+1, 1000000) AS next FROM project_milestones WHERE project_id=$1',
          [projectId],
        )
      ).rows[0].next;
    const fields = [
      data.title,
      data.description,
      data.start,
      data.due,
      data.assigneeId,
      order,
      data.status,
      data.completionMode,
      userId,
      projectId,
    ];
    const {
      rows: [milestone],
    } = previous
      ? await client.query(
          `
        UPDATE project_milestones SET title=$1, description=$2, start_at=$3, due_at=$4, assignee_id=$5,
          sort_order=$6, status=$7, completion_mode=$8, updated_by=$9, updated_at=now(),
          completed_at=CASE WHEN $7='completed' THEN coalesce(completed_at, now()) ELSE NULL END, revision=revision+1
        WHERE project_id=$10 AND id=$11 RETURNING ${milestoneFields}
      `,
          [...fields, milestoneId],
        )
      : await client.query(
          `
        INSERT INTO project_milestones(title,description,start_at,due_at,assignee_id,sort_order,status,completion_mode,
          created_by,updated_by,project_id,completed_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$9,$10,CASE WHEN $7='completed' THEN now() ELSE NULL END)
        RETURNING ${milestoneFields}
      `,
          fields,
        );
    await client.query('DELETE FROM milestone_tasks WHERE project_id=$1 AND milestone_id=$2', [
      projectId,
      milestone.id,
    ]);
    if (data.tasks.length) {
      await client.query(
        `
        INSERT INTO milestone_tasks(project_id,milestone_id,task_id,required,submission_required)
        SELECT $1,$2,t.id,t.required,t."submissionRequired"
        FROM jsonb_to_recordset($3::jsonb) AS t(id uuid, required boolean, "submissionRequired" boolean)
      `,
        [projectId, milestone.id, JSON.stringify(data.tasks)],
      );
    }
    if (data.status === 'completed') {
      const { rows } = await client.query(
        'SELECT required,satisfied FROM milestone_task_progress WHERE project_id=$1 AND milestone_id=$2',
        [projectId, milestone.id],
      );
      if (!readyToComplete(rows)) {
        throw new RoadmapError(
          409,
          'MILESTONE_NOT_READY',
          '필수 업무의 완료 상태와 제출 여부를 먼저 확인해 주세요.',
        );
      }
    }
    const newlyCompleted = data.status === 'completed' && previous?.status !== 'completed';
    await audit(
      client,
      milestone,
      userId,
      !previous ? 'created' : newlyCompleted ? 'completed' : 'updated',
    );
    if (newlyCompleted)
      await notify(client, milestone, 'milestone_completed', '마일스톤을 완료했습니다');
    if (
      previous &&
      (+previous.due_at !== +milestone.due_at ||
        (previous.start_at?.getTime() ?? null) !== (milestone.start_at?.getTime() ?? null))
    ) {
      await notify(client, milestone, 'milestone_schedule_changed', '마일스톤 일정이 변경됐어요');
    }
    return milestone;
  });
  res.status(milestoneId ? 200 : 201).json({ id: result.id, revision: result.revision });
}

router.get(
  base,
  ...handler(false, async (req, res, { pool, projectId }) => {
    await reminderSweep(pool, { projectId });
    const roadmap = await getRoadmap(pool, projectId);
    res.json(req.query.summary === '1' ? { summary: roadmap.summary } : roadmap);
  }),
);
router.post(base, ...handler(true, save));
router.patch(`${base}/:milestoneId`, ...handler(true, save));
router.delete(
  `${base}/:milestoneId`,
  ...handler(true, async (req, res, { pool, projectId, userId, milestoneId }) => {
    await transaction(pool, async (client) => {
      await lockProject(client, projectId);
      const milestone = await findMilestone(client, projectId, milestoneId);
      checkRevision(req.body, milestone);
      await audit(client, milestone, userId, 'deleted');
      await client.query('DELETE FROM project_milestones WHERE project_id=$1 AND id=$2', [
        projectId,
        milestoneId,
      ]);
    });
    res.status(204).end();
  }),
);
router.get(
  `${base}/:milestoneId/history`,
  ...handler(false, async (_req, res, { pool, projectId, milestoneId }) => {
    await findMilestone(pool, projectId, milestoneId);
    const { rows: history } = await pool.query(
      `
    SELECT h.id, h.action, h.created_at, h.snapshot, u.display_name AS actor_name
    FROM milestone_history h LEFT JOIN users u ON u.id=h.actor_id
    WHERE h.project_id=$1 AND h.milestone_id=$2 ORDER BY h.id DESC LIMIT 50
  `,
      [projectId, milestoneId],
    );
    res.json({ history });
  }),
);

module.exports = router;
