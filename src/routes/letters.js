const { Router } = require('express');
const { createRewriteService, RewriteError } = require('../letters/rewrite');
const { requirePool } = require('../db/pool');
const { requireAuthSetup, requireAuth, projectIdParam, letterIdParam, handleDatabaseError } = require('../middleware/auth');

async function isMember(pool, projectId, userId) {
  const result = await pool.query('SELECT 1 FROM project_members WHERE project_id=$1 AND user_id=$2', [projectId, userId]);
  return result.rowCount > 0;
}

function createRewriteRouter({ service = createRewriteService(), pool = requirePool } = {}) {
  const router = Router();
  router.route('/projects/:projectId/rewrite').all(requireAuthSetup, requireAuth, projectIdParam, async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    try {
      if (!(await isMember(pool(), req.params.projectId, req.session.userId))) {
        return res.status(404).json({ error: 'PROJECT_NOT_FOUND', message: '프로젝트를 찾을 수 없습니다.' });
      }
      next();
    } catch (error) {
      handleDatabaseError(error, res);
    }
  }).get((_req, res) => {
    res.json(service.status());
  }).post(async (req, res) => {
    try {
      res.json(await service.rewrite(req.session.userId, req.body));
    } catch (error) {
      if (error instanceof RewriteError) {
        return res.status(error.status).json({ error: error.code, message: error.message });
      }
      // This route deliberately avoids logging request, response, or SDK errors.
      res.status(502).json({ error: 'REWRITE_FAILED', message: 'AI 문장 정리를 완료하지 못했습니다.' });
    }
  });
  return router;
}

const router = Router();
router.use(createRewriteRouter());
router.use(requireAuthSetup, requireAuth);

router.get('/projects/:projectId/recipients', projectIdParam, async (req, res) => {
  try {
    const pool = requirePool();
    if (!(await isMember(pool, req.params.projectId, req.session.userId))) return res.status(404).json({ error: 'PROJECT_NOT_FOUND', message: '프로젝트를 찾을 수 없습니다.' });
    const result = await pool.query(`SELECT u.id,u.display_name,pm.role FROM project_members pm JOIN users u ON u.id=pm.user_id
      WHERE pm.project_id=$1 AND pm.user_id<>$2 ORDER BY u.display_name`, [req.params.projectId, req.session.userId]);
    res.json({ recipients: result.rows.map(row => ({ id: row.id, displayName: row.display_name, role: row.role })) });
  } catch (error) { handleDatabaseError(error, res); }
});

router.get('/projects/:projectId/inbox', projectIdParam, async (req, res) => {
  try {
    const pool = requirePool();
    const projectId = req.params.projectId;
    if (!(await isMember(pool, projectId, req.session.userId))) return res.status(404).json({ error: 'PROJECT_NOT_FOUND', message: '프로젝트를 찾을 수 없습니다.' });
    const result = await pool.query(`SELECT id,body,created_at,read_at,anonymous FROM private_letters
      WHERE project_id=$1 AND recipient_user_id=$2 ORDER BY created_at DESC LIMIT 100`, [projectId, req.session.userId]);
    res.json({ messages: result.rows });
  } catch (error) { handleDatabaseError(error, res); }
});

router.patch('/projects/:projectId/inbox/:letterId/read', projectIdParam, letterIdParam, async (req, res) => {
  try {
    const pool = requirePool();
    const projectId = req.params.projectId;
    if (!(await isMember(pool, projectId, req.session.userId))) return res.status(404).json({ error: 'PROJECT_NOT_FOUND', message: '프로젝트를 찾을 수 없습니다.' });
    const result = await pool.query(`UPDATE private_letters SET read_at=COALESCE(read_at,now())
      WHERE id=$1 AND project_id=$2 AND recipient_user_id=$3
      RETURNING id,body,created_at,read_at,anonymous`, [req.params.letterId, projectId, req.session.userId]);
    if (!result.rowCount) return res.status(404).json({ error: 'LETTER_NOT_FOUND', message: '편지를 찾을 수 없습니다.' });
    res.json({ message: result.rows[0] });
  } catch (error) { handleDatabaseError(error, res); }
});

router.post('/projects/:projectId/send', projectIdParam, async (req, res) => {
  const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
  const recipients = Array.isArray(req.body?.recipientIds) ? [...new Set(req.body.recipientIds)] : [];
  const requestKey = req.body?.requestKey;
  if (!body || body.length > 4000) return res.status(400).json({ error: 'INVALID_LETTER', message: '전달문은 1자 이상 4,000자 이하여야 합니다.' });
  if (req.body?.approvalConfirmed !== true) return res.status(400).json({ error: 'APPROVAL_REQUIRED', message: '전송 전 최종 확인이 필요합니다.' });
  if (!recipients.length || recipients.length > 100 || recipients.some(id => typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))) return res.status(400).json({ error: 'INVALID_RECIPIENTS', message: '프로젝트 수신자를 선택해 주세요.' });
  if (typeof requestKey !== 'string' || !/^[0-9a-f-]{36}$/i.test(requestKey)) return res.status(400).json({ error: 'INVALID_REQUEST_KEY', message: '전송 확인 키가 올바르지 않습니다.' });
  try {
    const pool = requirePool();
    const projectId = req.params.projectId;
    const senderId = req.session.userId;
    if (!(await isMember(pool, projectId, senderId))) return res.status(404).json({ error: 'PROJECT_NOT_FOUND', message: '프로젝트를 찾을 수 없습니다.' });
    if (recipients.includes(senderId)) return res.status(400).json({ error: 'INVALID_RECIPIENTS', message: '자신에게는 전달할 수 없습니다.' });
    const valid = await pool.query('SELECT user_id FROM project_members WHERE project_id=$1 AND user_id=ANY($2::uuid[])', [projectId, recipients]);
    if (valid.rowCount !== recipients.length) return res.status(404).json({ error: 'RECIPIENT_NOT_FOUND', message: '선택한 수신자가 이 프로젝트의 등록 멤버가 아닙니다.' });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const deliveryId = require('node:crypto').randomUUID();
      const inserted = [];
      for (const recipientId of recipients) {
        const result = await client.query(`INSERT INTO private_letters(delivery_id,project_id,sender_user_id,recipient_user_id,body,anonymous,request_key)
          VALUES($1,$2,$3,$4,$5,true,$6) ON CONFLICT(project_id,sender_user_id,request_key,recipient_user_id) DO NOTHING
          RETURNING id`, [deliveryId, projectId, senderId, recipientId, body, requestKey]);
        inserted.push(...result.rows);
      }
      if (!inserted.length) {
        const prior = await client.query(`SELECT recipient_user_id,body FROM private_letters
          WHERE project_id=$1 AND sender_user_id=$2 AND request_key=$3`, [projectId, senderId, requestKey]);
        const sameRecipients = prior.rowCount === recipients.length && recipients.every(id => prior.rows.some(row => row.recipient_user_id === id));
        const sameBody = prior.rows.every(row => row.body === body);
        if (!sameRecipients || !sameBody) {
          await client.query('ROLLBACK');
          return res.status(409).json({ error: 'REQUEST_KEY_REUSED', message: '이 전송 확인 키는 다른 내용이나 수신자에 이미 사용되었습니다. 편지 내용을 다시 확인해 주세요.' });
        }
      }
      await client.query('COMMIT');
      res.status(inserted.length ? 201 : 200).json({ sent: true, duplicate: inserted.length === 0, deliveredCount: inserted.length });
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  } catch (error) { handleDatabaseError(error, res); }
});

module.exports = router;
module.exports.createRewriteRouter = createRewriteRouter;
