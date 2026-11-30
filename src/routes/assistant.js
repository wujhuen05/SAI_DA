const { Router } = require('express');
const { requirePool } = require('../db/pool');
const { requireAuthSetup, requireAuth, projectIdParam, handleDatabaseError } = require('../middleware/auth');
const { createProjectTools } = require('../assistant/project-tools');
const { answerProjectQuestion } = require('../assistant/respond');

const router = Router();
router.use(requireAuthSetup, requireAuth);

async function projectMember(projectId, userId) {
  return requirePool().query('SELECT 1 FROM project_members WHERE project_id=$1 AND user_id=$2', [projectId, userId]);
}

router.get('/projects/:projectId/conversation', projectIdParam, async (req, res) => {
  try {
    if (!(await projectMember(req.params.projectId, req.session.userId)).rowCount) return res.status(404).json({ error: 'PROJECT_NOT_FOUND', message: '프로젝트를 찾을 수 없습니다.' });
    const conversation = await requirePool().query('SELECT id FROM assistant_conversations WHERE project_id=$1 AND user_id=$2 AND context=\'project\'', [req.params.projectId, req.session.userId]);
    if (!conversation.rowCount) return res.json({ conversationId: null, messages: [] });
    const messages = await requirePool().query(`SELECT id,role,content,sources,created_at FROM (
      SELECT id,role,content,sources,created_at,sequence_no FROM assistant_messages WHERE conversation_id=$1 AND project_id=$2 AND user_id=$3
      ORDER BY sequence_no DESC LIMIT 100
    ) recent ORDER BY sequence_no`, [conversation.rows[0].id, req.params.projectId, req.session.userId]);
    res.json({ conversationId: conversation.rows[0].id, messages: messages.rows });
  } catch (error) { handleDatabaseError(error, res); }
});

router.post('/projects/:projectId/chat', projectIdParam, async (req, res) => {
  const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
  if (!question || question.length > 2000) return res.status(400).json({ error: 'INVALID_QUESTION', message: '질문은 1자 이상 2,000자 이하여야 합니다.' });
  try {
    const projectId = req.params.projectId;const userId = req.session.userId;
    if (!(await projectMember(projectId, userId)).rowCount) return res.status(404).json({ error: 'PROJECT_NOT_FOUND', message: '프로젝트를 찾을 수 없습니다.' });
    const tools = createProjectTools({ pool: requirePool(), projectId, userId });
    const result = await answerProjectQuestion(question, tools);
    if(result.answer.length>3800)result.answer=`${result.answer.slice(0,3760)}\n… 표시 분량을 줄였습니다. 더 구체적으로 질문해 주세요.`;
    // Letter-mode content is never routed into project data tools or persisted in a project conversation.
    if (result.intent === 'private_letter') return res.json({ answer: result.answer, sources: [], intent: result.intent, ruleBased: true, saved: false });

    const client = await requirePool().connect();
    try {
      await client.query('BEGIN');
      const conversation = await client.query(`INSERT INTO assistant_conversations(project_id,user_id,context)
        VALUES($1,$2,'project') ON CONFLICT(project_id,user_id) DO UPDATE SET updated_at=now() RETURNING id`, [projectId, userId]);
      const conversationId = conversation.rows[0].id;
      await client.query(`INSERT INTO assistant_messages(conversation_id,project_id,user_id,role,content,sources)
        VALUES($1,$2,$3,'user',$4,'[]'::jsonb),($1,$2,$3,'assistant',$5,$6::jsonb)`, [conversationId, projectId, userId, question, result.answer, JSON.stringify(result.sources)]);
      await client.query('UPDATE assistant_conversations SET updated_at=now() WHERE id=$1 AND project_id=$2 AND user_id=$3', [conversationId, projectId, userId]);
      await client.query('COMMIT');
      res.json({ answer: result.answer, sources: result.sources, intent: result.intent, conversationId, ruleBased: true, saved: true });
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  } catch (error) { handleDatabaseError(error, res); }
});

module.exports = router;
