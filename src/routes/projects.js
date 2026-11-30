const { Router } = require('express');
const { randomBytes } = require('node:crypto');
const { requirePool } = require('../db/pool');
const { requireAuthSetup, requireAuth, projectIdParam, handleDatabaseError } = require('../middleware/auth');

const router = Router();
router.use(requireAuthSetup, requireAuth);

function validText(value, maximum, allowEmpty = false) {
  return typeof value === 'string' && value.length <= maximum && (allowEmpty || value.trim().length > 0);
}

router.get('/', async (request, response) => {
  try {
    const result = await requirePool().query(`
      SELECT p.id, p.name, p.description, p.created_at,
             pm.role, COUNT(all_members.user_id)::int AS member_count,
             CASE WHEN pm.role IN ('owner', 'admin') THEN p.invite_code END AS invite_code
      FROM project_members pm
      JOIN projects p ON p.id = pm.project_id
      JOIN project_members all_members ON all_members.project_id = p.id
      WHERE pm.user_id = $1
      GROUP BY p.id, pm.role
      ORDER BY p.updated_at DESC, p.created_at DESC
    `, [request.session.userId]);
    response.json({ projects: result.rows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      role: row.role,
      memberCount: row.member_count,
      inviteCode: row.invite_code || null
    })) });
  } catch (error) {
    handleDatabaseError(error, response);
  }
});

router.post('/', async (request, response) => {
  const { name, description = '' } = request.body || {};
  if (!validText(name, 100) || !validText(description, 1000, true)) {
    return response.status(400).json({ error: 'INVALID_INPUT', message: '프로젝트명과 설명을 확인해 주세요.' });
  }

  const pool = requirePool();
  let client;
  let transactionStarted = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    transactionStarted = true;
    const inviteCode = randomBytes(9).toString('base64url');
    const projectResult = await client.query(
      'INSERT INTO projects (name, description, invite_code, created_by) VALUES ($1, $2, $3, $4) RETURNING id, name, description, invite_code',
      [name.trim(), description.trim(), inviteCode, request.session.userId]
    );
    const project = projectResult.rows[0];
    await client.query(
      'INSERT INTO project_members (project_id, user_id, role) VALUES ($1, $2, $3)',
      [project.id, request.session.userId, 'owner']
    );
    await client.query('COMMIT');
    transactionStarted = false;
    response.status(201).json({ project: { ...project, role: 'owner', memberCount: 1 } });
  } catch (error) {
    if (client && transactionStarted) await client.query('ROLLBACK');
    handleDatabaseError(error, response);
  } finally {
    client?.release();
  }
});

router.post('/join', async (request, response) => {
  const inviteCode = typeof request.body?.inviteCode === 'string' ? request.body.inviteCode.trim() : '';
  if (!/^[A-Za-z0-9_-]{12,32}$/.test(inviteCode)) {
    return response.status(400).json({ error: 'INVALID_INVITE_CODE', message: '초대 코드를 확인해 주세요.' });
  }

  try {
    const pool = requirePool();
    const projectResult = await pool.query(
      'SELECT id, name, description, created_by FROM projects WHERE invite_code = $1',
      [inviteCode]
    );
    if (!projectResult.rowCount) {
      return response.status(404).json({ error: 'INVITE_NOT_FOUND', message: '유효한 초대 코드를 찾을 수 없습니다.' });
    }
    const project = projectResult.rows[0];
    const joined = await pool.query(`
      INSERT INTO project_members (project_id, user_id, role, invited_by)
      VALUES ($1, $2, 'member', $3)
      ON CONFLICT (project_id, user_id) DO NOTHING
      RETURNING user_id
    `, [project.id, request.session.userId, project.created_by]);
    response.status(joined.rowCount ? 201 : 200).json({
      project: { ...project, role: 'member' },
      alreadyMember: joined.rowCount === 0
    });
  } catch (error) {
    handleDatabaseError(error, response);
  }
});

router.get('/:projectId', projectIdParam, async (request, response) => {
  try {
    const result = await requirePool().query(`
      SELECT p.id, p.name, p.description, p.created_at, pm.role,
             CASE WHEN pm.role IN ('owner', 'admin') THEN p.invite_code END AS invite_code
      FROM projects p
      JOIN project_members pm ON pm.project_id = p.id
      WHERE p.id = $1 AND pm.user_id = $2
    `, [request.params.projectId, request.session.userId]);
    if (!result.rowCount) {
      return response.status(404).json({ error: 'PROJECT_NOT_FOUND', message: '프로젝트를 찾을 수 없습니다.' });
    }
    const project = result.rows[0];
    response.json({ project: {
      id: project.id,
      name: project.name,
      description: project.description,
      role: project.role,
      inviteCode: project.invite_code || null
    } });
  } catch (error) {
    handleDatabaseError(error, response);
  }
});

router.get('/:projectId/members', projectIdParam, async (request, response) => {
  try {
    const pool = requirePool();
    const access = await pool.query(
      'SELECT 1 FROM project_members WHERE project_id = $1 AND user_id = $2',
      [request.params.projectId, request.session.userId]
    );
    if (!access.rowCount) {
      return response.status(404).json({ error: 'PROJECT_NOT_FOUND', message: '프로젝트를 찾을 수 없습니다.' });
    }
    const result = await pool.query(`
      SELECT u.id, u.display_name, u.email, pm.role, pm.joined_at
      FROM project_members pm
      JOIN users u ON u.id = pm.user_id
      WHERE pm.project_id = $1
      ORDER BY CASE pm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, pm.joined_at
    `, [request.params.projectId]);
    response.json({ members: result.rows.map((member) => ({
      id: member.id,
      displayName: member.display_name,
      email: member.email,
      role: member.role,
      joinedAt: member.joined_at
    })) });
  } catch (error) {
    handleDatabaseError(error, response);
  }
});

module.exports = router;