const { Router } = require('express');
const { createHash, randomUUID } = require('node:crypto');
const path = require('node:path');
const { requirePool } = require('../db/pool');
const { requireAuthSetup, requireAuth, projectIdParam, handleDatabaseError } = require('../middleware/auth');
const { storageConfig, createUploadUrl, objectInfo, downloadObject, signedDownloadUrl, deleteObject } = require('../storage');
const { parseKakaoCsv, KakaoCsvError } = require('../analysis/kakao-csv');
const { AnalysisError, createRecordAnalysis, prepareAnalysis, maxSourceBytes, matchAssignees } = require('../analysis/llm');
const { mockAnalyze } = require('../analysis/mock');
const { compareTaskCandidate, textSimilarity } = require('../analysis/compare');

const router = Router();
const recordAnalysis = createRecordAnalysis();
const activeRecordAnalyses = new Set();
router.use(requireAuthSetup, requireAuth);
const recordExt = new Set(['.txt', '.md']);
const analysisRecordExt = new Set([...recordExt, '.csv']);
const deliverableExt = new Set(['.pdf', '.pptx', '.docx']);
const deliverableTypes = new Set(['application/pdf','application/vnd.openxmlformats-officedocument.presentationml.presentation','application/vnd.openxmlformats-officedocument.wordprocessingml.document']);
const sha = (buffer) => createHash('sha256').update(buffer).digest('hex');
const messageContentFingerprint = (content) => sha(Buffer.from(String(content||'').normalize('NFC').replace(/\s+/g,' ').trim()));
const safeName = (name) => path.basename(name).replace(/[\r\n"\\]/g, '_').slice(0, 240);
const MAX_RECORD_BYTES = 2 * 1024 * 1024;
const MAX_SUBMISSION_BYTES = 50 * 1024 * 1024;
function boundedLimit(envName, defaultValue) { const value=Number(process.env[envName]);return Number.isSafeInteger(value)&&value>0?Math.min(value,defaultValue):defaultValue; }
const APP_STORAGE_LIMIT = boundedLimit('APP_STORAGE_LIMIT_BYTES', 500 * 1024 * 1024);
const PROJECT_STORAGE_LIMIT = boundedLimit('PROJECT_STORAGE_LIMIT_BYTES', 100 * 1024 * 1024);

async function access(projectId, userId) {
  const result = await requirePool().query('SELECT role FROM project_members WHERE project_id=$1 AND user_id=$2', [projectId, userId]);
  return result.rows[0] || null;
}
async function analysisDraftDetail(draftId, projectId) {
  const pool=requirePool();
  const draft=await pool.query(`SELECT d.id,d.project_id,d.created_by,d.original_name,d.source_kind,d.content_sha256,d.duplicate_message_count,d.mode,d.mode_label,d.summary,d.summary_evidence,d.status,d.created_at,u.display_name AS creator_name
    FROM record_analysis_drafts d JOIN users u ON u.id=d.created_by WHERE d.id=$1 AND d.project_id=$2`,[draftId,projectId]);
  if(!draft.rowCount)return null;
  const items=await pool.query(`SELECT i.*, assignee.display_name AS assignee_display_name, reviewer.display_name AS reviewer_name,
      (SELECT json_agg(jsonb_build_object('lineNumber',e.line_number,'excerpt',e.excerpt)
        || jsonb_strip_nulls(jsonb_build_object('speaker',e.speaker,'occurredAt',e.occurred_at)) ORDER BY e.id) FROM record_analysis_evidence e WHERE e.item_id=i.id) AS evidence
    FROM record_analysis_items i LEFT JOIN users assignee ON assignee.id=i.assignee_id LEFT JOIN users reviewer ON reviewer.id=i.reviewed_by
    WHERE i.draft_id=$1 AND i.project_id=$2 ORDER BY i.created_at,i.id`,[draftId,projectId]);
  return {...draft.rows[0],items:items.rows};
}
async function taskAccess(taskId, userId) {
  const result = await requirePool().query('SELECT t.*, pm.role FROM tasks t JOIN project_members pm ON pm.project_id=t.project_id AND pm.user_id=$2 WHERE t.id=$1', [taskId, userId]);
  return result.rows[0] || null;
}
function parseKakao(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  const parsed = [];
  let currentDay = null;
  for (const [lineIndex,line] of lines.entries()) {
    const dayMatch=line.match(/^(?:-+\s*)?(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일/);
    if(dayMatch&&!line.includes(':')){currentDay=[dayMatch[1],dayMatch[2],dayMatch[3]];continue;}
    let speaker, stamp, content;
    let m=line.match(/^\[(\d{4})[.\-/년 ]+\s*(\d{1,2})[.\-/월 ]+\s*(\d{1,2})일?\s+((?:오전|오후)\s*)?(\d{1,2}):(\d{2})\]\s*([^:]+?)\s*:\s*(.*)$/);
    if(m){speaker=m[7];stamp=[m[1],m[2],m[3],m[4],m[5],m[6]];content=m[8];}
    else {
      m=line.match(/^([^,]{1,80}),?\s*\[(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일\s*((?:오전|오후)\s*)?(\d{1,2}):(\d{2})\]\s*:?\s*(.*)$/);
      if(m){speaker=m[1];stamp=[m[2],m[3],m[4],m[5],m[6],m[7]];content=m[8];}
      else {
        m=line.match(/^(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일\s*((?:오전|오후)\s*)?(\d{1,2}):(\d{2}),\s*([^:]+?)\s*:\s*(.*)$/);
        if(!m){
          const short=line.match(/^\[((?:오전|오후)\s*)?(\d{1,2}):(\d{2})\]\s*([^:]+?)\s*:\s*(.*)$/);
          if(!short||!currentDay){
            const previous = parsed.at(-1);
            if (previous && !short && line.trim()) previous.content += '\n' + line.trim();
            continue;
          }
          speaker=short[4];stamp=[...currentDay,short[1],short[2],short[3]];content=short[5];
        } else {speaker=m[7];stamp=[m[1],m[2],m[3],m[4],m[5],m[6]];content=m[8];}
      }
    }
    const [year,month,day,ampm,hour,minute]=stamp;let h=Number(hour);if(ampm?.includes('오후')&&h<12)h+=12;if(ampm?.includes('오전')&&h===12)h=0;
    const date = new Date(Date.UTC(+year, month - 1, +day, h, +minute));
    const validDate = +year >= 100 && date.getUTCMonth() === month - 1 && date.getUTCDate() === +day
      && h <= 23 && +minute <= 59 && (!ampm || (+hour >= 1 && +hour <= 12));
    if(content.trim())parsed.push({speaker:speaker.trim(),occurredAt:validDate ? new Date(date.getTime() - 9 * 3600000).toISOString() : null,content:content.trim(),lineNumber:lineIndex+1});
  }
  return parsed;
}

function parseRecordMessages(text, extension) {
  if (extension === '.csv') return parseKakaoCsv(text);
  const kakao = parseKakao(text);
  if (kakao.length) return kakao;
  return text.split(/\r?\n/).map((content, index) => ({ content: content.trim(), lineNumber: index + 1, speaker: null, occurredAt: null })).filter((item) => item.content);
}
function messageFingerprint(message) {
  return sha(Buffer.from(`${message.speaker||''}\0${message.occurredAt||''}\0${message.content.normalize('NFC').replace(/\s+/g,' ').trim()}`));
}
function validLink(value) {
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || !url.hostname.includes('.')) return false;
    const host = url.hostname.toLowerCase();
    return host !== 'localhost' && !host.endsWith('.localhost') && !host.endsWith('.local') && !/^\d+(\.\d+){3}$/.test(host) && !host.startsWith('[');
  } catch { return false; }
}
async function reserveUpload({ projectId, taskId, userId, kind, originalName, byteSize, reservationBytes=MAX_SUBMISSION_BYTES, mimeType, digest, objectKey }) {
  const pool = requirePool();
  const expired = await pool.query("SELECT id,object_key FROM storage_upload_intents WHERE state IN ('pending','processing','failed') AND expires_at<=now() ORDER BY expires_at LIMIT 50");
  for (const intent of expired.rows) {
    try { await deleteObject(intent.object_key); await pool.query("UPDATE storage_upload_intents SET state='expired' WHERE id=$1 AND state IN ('pending','processing','failed')", [intent.id]); } catch { /* Keep the reservation until an expired object can be removed. */ }
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('saida-storage-global'))");
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`saida-project-${projectId}`]);
    const projectUsage = await client.query(`SELECT COALESCE(sum(size),0)::bigint AS bytes FROM (
      SELECT byte_size AS size FROM collaboration_records WHERE project_id=$1 AND retention_state<>'deleted'
      UNION ALL SELECT s.byte_size FROM task_submissions s JOIN tasks t ON t.id=s.task_id WHERE t.project_id=$1
      UNION ALL SELECT reservation_bytes FROM storage_upload_intents WHERE project_id=$1 AND state IN ('pending','processing','failed') AND expires_at>now()
    ) usage`, [projectId]);
    const appUsage = await client.query(`SELECT COALESCE(sum(size),0)::bigint AS bytes FROM (
      SELECT byte_size AS size FROM collaboration_records WHERE retention_state<>'deleted'
      UNION ALL SELECT byte_size FROM task_submissions
      UNION ALL SELECT reservation_bytes FROM storage_upload_intents WHERE state IN ('pending','processing','failed') AND expires_at>now()
    ) usage`);
    if (Number(projectUsage.rows[0].bytes) + reservationBytes > PROJECT_STORAGE_LIMIT || Number(appUsage.rows[0].bytes) + reservationBytes > APP_STORAGE_LIMIT) {
      await client.query('ROLLBACK');
      const error = new Error('APP_STORAGE_LIMIT'); error.code = 'APP_STORAGE_LIMIT'; throw error;
    }
    const inserted = await client.query(`INSERT INTO storage_upload_intents(project_id,task_id,user_id,kind,original_name,object_key,byte_size,reservation_bytes,mime_type,sha256,expires_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now()+interval '2 hours') RETURNING id`,
    [projectId,taskId,userId,kind,safeName(originalName),objectKey,byteSize,reservationBytes,mimeType,digest]);
    await client.query('COMMIT');
    return inserted.rows[0].id;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    throw error;
  } finally { client.release(); }
}
function storageLimitError(error, response) {
  if (error.code === 'APP_STORAGE_LIMIT') return response.status(413).json({ error: error.code, message: '앱 또는 프로젝트 저장 한도에 도달했습니다. 기존 파일을 정리하거나 관리자에게 문의해 주세요.' });
  return false;
}
async function usageForProject(projectId) {
  const pool=requirePool();
  const project=await pool.query(`SELECT COALESCE(sum(size),0)::bigint AS bytes FROM (
    SELECT byte_size size FROM collaboration_records WHERE project_id=$1 AND retention_state<>'deleted'
    UNION ALL SELECT s.byte_size FROM task_submissions s JOIN tasks t ON t.id=s.task_id WHERE t.project_id=$1
    UNION ALL SELECT reservation_bytes FROM storage_upload_intents WHERE project_id=$1 AND state IN ('pending','processing','failed') AND expires_at>now()
  ) x`,[projectId]);
  const app=await pool.query(`SELECT COALESCE(sum(size),0)::bigint AS bytes FROM (
    SELECT byte_size size FROM collaboration_records WHERE retention_state<>'deleted'
    UNION ALL SELECT byte_size FROM task_submissions
    UNION ALL SELECT reservation_bytes FROM storage_upload_intents WHERE state IN ('pending','processing','failed') AND expires_at>now()
  ) x`);
  return {project:{usedBytes:Number(project.rows[0].bytes),limitBytes:PROJECT_STORAGE_LIMIT},app:{usedBytes:Number(app.rows[0].bytes),limitBytes:APP_STORAGE_LIMIT}};
}
async function signedUploadResponse(objectKey) {
  const signed = await createUploadUrl(objectKey);
  const config = storageConfig();
  return { path: signed.path, token: signed.token, uploadUrl: signed.signedUrl, storageUrl: config.url, bucket: config.bucket };
}
async function failIntent(intentId, objectKey) {
  try {
    if (objectKey && storageConfig()) await deleteObject(objectKey);
    await requirePool().query("UPDATE storage_upload_intents SET state='failed' WHERE id=$1 AND state IN ('pending','processing')", [intentId]);
  } catch { /* Keep its quota reservation so failed cleanup cannot hide stored bytes. */ }
}

router.get('/projects/:projectId/tasks', projectIdParam, async (req,res) => {
  try {
    if (!await access(req.params.projectId, req.session.userId)) return res.status(404).json({error:'PROJECT_NOT_FOUND'});
    const result = await requirePool().query(`WITH submission_rows AS (
        SELECT task_id,submitted_by,submitted_at,is_late FROM task_submissions
        UNION ALL SELECT task_id,submitted_by,submitted_at,is_late FROM task_submission_links
      ), submission_rollup AS (
        SELECT task_id,count(*)::int AS submission_count,max(submitted_at) AS latest_submission_at,
          (array_agg(is_late ORDER BY submitted_at DESC))[1] AS latest_submission_late,
          count(*) FILTER(WHERE submitted_by=$2)::int AS my_submission_count
        FROM submission_rows GROUP BY task_id
      ), clock AS (SELECT now() AS server_now)
      SELECT t.*,u.display_name AS assignee_name,coalesce(s.submission_count,0)::int AS submission_count,
        s.latest_submission_at,s.latest_submission_late,coalesce(s.my_submission_count,0)::int AS my_submission_count,
        c.server_now,floor(extract(epoch FROM (t.due_at-c.server_now)))::bigint AS seconds_to_due,
        CASE WHEN coalesce(s.submission_count,0)>0 THEN CASE WHEN s.latest_submission_late THEN 'late_submitted' ELSE 'submitted' END
          WHEN t.due_at<c.server_now THEN 'overdue' WHEN t.due_at<=c.server_now+interval '24 hours' THEN 'deadline_soon' ELSE 'not_submitted' END AS submission_state
      FROM tasks t CROSS JOIN clock c LEFT JOIN submission_rollup s ON s.task_id=t.id
      LEFT JOIN users u ON u.id=t.assignee_id WHERE t.project_id=$1 ORDER BY t.due_at`, [req.params.projectId,req.session.userId]);
    res.json({tasks: result.rows.map(taskJson)});
  } catch(e) { handleDatabaseError(e,res); }
});
function taskJson(t) { return {id:t.id, projectId:t.project_id, title:t.title, description:t.description, requirements:t.requirements, assigneeId:t.assignee_id, assigneeName:t.assignee_name, dueAt:t.due_at, status:t.status, submissionCount:t.submission_count, latestSubmissionAt:t.latest_submission_at, latestSubmissionLate:t.latest_submission_late, submissionState:t.submission_state, secondsToDue:t.seconds_to_due===undefined?null:Number(t.seconds_to_due), serverNow:t.server_now||null, mySubmissionCount:t.my_submission_count}; }

router.post('/projects/:projectId/tasks', projectIdParam, async (req,res) => {
  const b=req.body||{};
  if (typeof b.title!=='string'||!b.title.trim()||b.title.length>160||typeof b.description!=='string'||b.description.length>5000||typeof b.requirements!=='string'||b.requirements.length>5000||!b.dueAt||Number.isNaN(Date.parse(b.dueAt))) return res.status(400).json({error:'INVALID_INPUT',message:'업무 정보를 확인해 주세요.'});
  try {
    const role=await access(req.params.projectId,req.session.userId); if(!role)return res.status(404).json({error:'PROJECT_NOT_FOUND'});
    if(!['owner','admin'].includes(role.role))return res.status(403).json({error:'FORBIDDEN',message:'업무 생성은 관리자만 할 수 있습니다.'});
    if(b.assigneeId){const member=await requirePool().query('SELECT 1 FROM project_members WHERE project_id=$1 AND user_id=$2',[req.params.projectId,b.assigneeId]);if(!member.rowCount)return res.status(400).json({error:'INVALID_ASSIGNEE'});}
    const r=await requirePool().query(`INSERT INTO tasks(project_id,title,description,requirements,assignee_id,due_at,created_by) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,[req.params.projectId,b.title.trim(),b.description,b.requirements,b.assigneeId||null,b.dueAt,req.session.userId]);
    res.status(201).json({task:taskJson({...r.rows[0],submission_count:0,my_submission_count:0})});
  } catch(e){handleDatabaseError(e,res);}
});

router.patch('/tasks/:taskId', async(req,res)=>{
  try{
    const task=await taskAccess(req.params.taskId,req.session.userId); if(!task)return res.status(404).json({error:'TASK_NOT_FOUND'});
    const b=req.body||{}; const admin=['owner','admin'].includes(task.role);
    if(b.status!==undefined && !['not_started','in_progress','completed','blocked'].includes(b.status))return res.status(400).json({error:'INVALID_STATUS'});
    if(!admin && !(b.status!==undefined && task.assignee_id===req.session.userId && Object.keys(b).length===1))return res.status(403).json({error:'FORBIDDEN'});
    const values=[b.title??task.title,b.description??task.description,b.requirements??task.requirements,b.assigneeId===undefined?task.assignee_id:(b.assigneeId||null),b.dueAt??task.due_at,b.status??task.status,task.id];
    if(!admin && (values[0]!==task.title||values[1]!==task.description||values[2]!==task.requirements||values[3]!==task.assignee_id||String(values[4])!==String(task.due_at)))return res.status(403).json({error:'FORBIDDEN'});
    if(typeof values[0]!=='string'||!values[0].trim()||values[0].length>160||typeof values[1]!=='string'||values[1].length>5000||typeof values[2]!=='string'||values[2].length>5000||Number.isNaN(Date.parse(values[4])))return res.status(400).json({error:'INVALID_INPUT'});
    if(admin&&values[3]){const m=await requirePool().query('SELECT 1 FROM project_members WHERE project_id=$1 AND user_id=$2',[task.project_id,values[3]]);if(!m.rowCount)return res.status(400).json({error:'INVALID_ASSIGNEE'});}
    const updated=await requirePool().query(`UPDATE tasks SET title=$1,description=$2,requirements=$3,assignee_id=$4,due_at=$5,status=$6,updated_at=now() WHERE id=$7 RETURNING *`,values);
    const extras=await requirePool().query('SELECT ((SELECT count(*) FROM task_submissions WHERE task_id=$1)+(SELECT count(*) FROM task_submission_links WHERE task_id=$1))::int submission_count,((SELECT count(*) FROM task_submissions WHERE task_id=$1 AND submitted_by=$2)+(SELECT count(*) FROM task_submission_links WHERE task_id=$1 AND submitted_by=$2))::int my_submission_count',[task.id,req.session.userId]);
    res.json({task:taskJson({...updated.rows[0],...extras.rows[0]})});
  }catch(e){handleDatabaseError(e,res);}
});

// STEP 4 analysis is always deterministic Mock. This route never calls an external AI provider.
router.get('/projects/:projectId/analysis-drafts',projectIdParam,async(req,res)=>{
  try{
    if(!await access(req.params.projectId,req.session.userId))return res.status(404).json({error:'PROJECT_NOT_FOUND'});
    const result=await requirePool().query(`SELECT d.id,d.original_name,d.source_kind,d.mode,d.mode_label,d.status,d.duplicate_message_count,d.created_at,u.display_name AS creator_name,
      (SELECT count(*)::int FROM record_analysis_items i WHERE i.draft_id=d.id) AS item_count
      FROM record_analysis_drafts d JOIN users u ON u.id=d.created_by WHERE d.project_id=$1 ORDER BY d.created_at DESC LIMIT 50`,[req.params.projectId]);
    res.json({drafts:result.rows});
  }catch(e){handleDatabaseError(e,res);}
});
function analysisInput(body) {
  const { originalName, text } = body || {};
  const ext = typeof originalName === 'string' ? path.extname(originalName).toLowerCase() : '';
  if (!analysisRecordExt.has(ext) || !safeName(originalName) || originalName.includes('\0')
    || typeof text !== 'string' || !text.trim() || text.includes('\0')) {
    throw new AnalysisError(400, 'INVALID_ANALYSIS_INPUT', '비어 있지 않은 UTF-8 TXT·MD·CSV 파일을 선택해 주세요.');
  }
  if (Buffer.byteLength(text) > maxSourceBytes) {
    throw new AnalysisError(400, 'RECORD_ANALYSIS_LIMIT', '분석 원문은 UTF-8 96KiB 이하여야 합니다.');
  }

  const parsed = parseRecordMessages(text, ext);
  const sourceKind = ext === '.csv' || parsed.some((message) => message.speaker) ? 'kakao' : 'meeting';
  const messages = sourceKind === 'meeting' ? parsed.map((message) => {
    const speaker = /^([\p{L}][\p{L}\p{N} _.-]{0,39}):\s+\S/u.exec(message.content)?.[1].trim();
    return speaker ? { ...message, speaker } : message;
  }) : parsed;
  return { originalName: safeName(originalName), digest: sha(Buffer.from(text)), sourceKind, messages };
}

function recordAnalysisError(error, res) {
  if (error instanceof AnalysisError) return res.status(error.status).json({ error: error.code, message: error.message });
  if (error instanceof KakaoCsvError) return res.status(400).json({ error: 'INVALID_KAKAO_CSV', message: error.message });
  return handleDatabaseError(error, res);
}

router.get('/projects/:projectId/record-analysis', projectIdParam, async (req, res) => {
  try {
    if (!await access(req.params.projectId, req.session.userId)) return res.status(404).json({ error: 'PROJECT_NOT_FOUND' });
    const unavailable = recordAnalysis.availability();
    res.json({ available: !unavailable, message: unavailable?.message, maxSourceBytes });
  } catch (error) { recordAnalysisError(error, res); }
});

router.post('/projects/:projectId/record-analysis/estimate', projectIdParam, async (req, res) => {
  try {
    if (!await access(req.params.projectId, req.session.userId)) return res.status(404).json({ error: 'PROJECT_NOT_FOUND' });
    const input = analysisInput(req.body);
    const { quote } = prepareAnalysis(input.messages);
    res.json(quote);
  } catch (error) { recordAnalysisError(error, res); }
});

router.post('/projects/:projectId/record-analysis', projectIdParam, async (req, res) => {
  const { projectId } = req.params;
  const { userId } = req.session;
  let activeKey;
  try {
    if (!await access(projectId, userId)) return res.status(404).json({ error: 'PROJECT_NOT_FOUND' });
    const unavailable = recordAnalysis.availability();
    if (unavailable) throw unavailable;
    const input = analysisInput(req.body);
    const plan = prepareAnalysis(input.messages);
    const key = `${projectId}:${input.digest}`;
    if (activeRecordAnalyses.has(key)) throw new AnalysisError(409, 'ANALYSIS_IN_PROGRESS', '같은 기록을 분석하고 있습니다.');
    activeRecordAnalyses.add(key);
    activeKey = key;
    const pool = requirePool();
    const prior = await pool.query(
      "SELECT id, summary FROM record_analysis_drafts WHERE project_id=$1 AND content_sha256=$2 AND mode='openai'",
      [projectId, input.digest],
    );
    if (prior.rowCount) {
      return res.status(409).json({ error: 'DUPLICATE_ANALYSIS_FILE', message: '같은 기록의 OpenAI 분석 결과가 이미 있습니다.', existingRecord: prior.rows[0].id });
    }
    const result = await recordAnalysis.analyze(plan, req.body);
    const db = await pool.connect();
    let draftId;
    try {
      await db.query('BEGIN');
      const membership = await db.query('SELECT role FROM project_members WHERE project_id=$1 AND user_id=$2 FOR KEY SHARE', [projectId, userId]);
      if (!membership.rowCount) throw new AnalysisError(404, 'PROJECT_NOT_FOUND', '프로젝트를 찾을 수 없습니다.');
      const members = await db.query(
        'SELECT u.display_name FROM project_members pm JOIN users u ON u.id=pm.user_id WHERE pm.project_id=$1', [projectId],
      );
      const draft = await db.query(
        `INSERT INTO record_analysis_drafts(project_id,created_by,original_name,source_kind,content_sha256,mode,mode_label,status,summary,summary_evidence)
         VALUES($1,$2,$3,$4,$5,'openai','OpenAI · 검토 초안',$6,$7,$8::jsonb) RETURNING id`,
        [projectId, userId, input.originalName, input.sourceKind, input.digest, result.items.length ? 'reviewing' : 'reviewed', result.summary, JSON.stringify(result.summaryEvidence)],
      );
      draftId = draft.rows[0].id;
      await db.query(
        `INSERT INTO record_analysis_source_messages(draft_id,project_id,fingerprint,line_number)
         SELECT $1,$2,fingerprint,line_number FROM unnest($3::text[],$4::int[]) AS source(fingerprint,line_number)
         ON CONFLICT (project_id,fingerprint) DO NOTHING`,
        [draftId, projectId, input.messages.map(messageFingerprint), input.messages.map((message) => message.lineNumber)],
      );
      for (const item of result.items) {
        const { agreement, assigneeNames, headcount, dateExpression, dateBasis, datePrecision } = item;
        const metadata = { agreement, assigneeNames, headcount, dateExpression, dateBasis, datePrecision, resolvedAt: item.dueAt,
          matches: matchAssignees(assigneeNames, members.rows) };
        const saved = await db.query(
          `INSERT INTO record_analysis_items(draft_id,project_id,category,title,details,assignee_name,due_at,requirements,confidence,uncertainty,analysis_metadata)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb) RETURNING id`,
          [draftId, projectId, item.category, item.title, item.details, assigneeNames[0] || null, item.dueAt, item.requirements, item.confidence, item.uncertainty, JSON.stringify(metadata)],
        );
        for (const ref of item.evidence) {
          await db.query(
            'INSERT INTO record_analysis_evidence(item_id,line_number,excerpt,speaker,occurred_at) VALUES($1,$2,$3,$4,$5)',
            [saved.rows[0].id, ref.lineNumber, ref.excerpt, ref.speaker, ref.occurredAt],
          );
        }
      }
      await db.query('COMMIT');
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    } finally { db.release(); }
    const draft = await analysisDraftDetail(draftId, projectId);
    res.status(201).json({ draft, notice: '업무에 반영하기 전에 담당자와 마감일을 검토해 주세요.' });
  } catch (error) { recordAnalysisError(error, res); }
  finally { if (activeKey) activeRecordAnalyses.delete(activeKey); }
});

router.post('/projects/:projectId/analysis-drafts',projectIdParam,async(req,res)=>{
  const {originalName,text}=req.body||{};const ext=path.extname(String(originalName||'')).toLowerCase();
  if(!analysisRecordExt.has(ext)||typeof text!=='string'||!text.trim()||Buffer.byteLength(text,'utf8')>MAX_RECORD_BYTES)return res.status(400).json({error:'INVALID_ANALYSIS_INPUT',message:'TXT·MD·CSV 파일은 비어 있지 않아야 하며 2MB 이하여야 합니다.'});
  try{
    if(!await access(req.params.projectId,req.session.userId))return res.status(404).json({error:'PROJECT_NOT_FOUND'});
    const digest=sha(Buffer.from(text,'utf8'));
    const priorFile=await requirePool().query(`SELECT id,original_name FROM record_analysis_drafts WHERE project_id=$1 AND content_sha256=$2
      UNION ALL SELECT id,original_name FROM collaboration_records WHERE project_id=$1 AND sha256=$2 LIMIT 1`,[req.params.projectId,digest]);
    if(priorFile.rowCount)return res.status(409).json({error:'DUPLICATE_ANALYSIS_FILE',message:'이 프로젝트에서 동일한 기록 파일을 이미 처리했습니다. 이전 기록을 열어 주세요.',existingRecord:priorFile.rows[0]});
    const parsedMessages=parseRecordMessages(text,ext);if(!parsedMessages.length)return res.status(400).json({error:'NO_ANALYZABLE_TEXT',message:'분석할 문장을 찾지 못했습니다.'});
    const parsedFingerprints=parsedMessages.map(messageFingerprint);
    const savedMessages=await requirePool().query(`SELECT fingerprint FROM project_message_fingerprints WHERE project_id=$1 AND fingerprint=ANY($2::text[])
      UNION SELECT fingerprint FROM record_analysis_source_messages WHERE project_id=$1 AND fingerprint=ANY($2::text[])`,[req.params.projectId,parsedFingerprints]);
    const savedFingerprints=new Set(savedMessages.rows.map((row)=>row.fingerprint));
    const previousEvidence=await requirePool().query(`SELECT DISTINCT e.excerpt FROM record_analysis_evidence e JOIN record_analysis_items i ON i.id=e.item_id
      JOIN record_analysis_drafts d ON d.id=i.draft_id WHERE d.project_id=$1 AND d.source_kind='meeting'
      AND NOT EXISTS(SELECT 1 FROM record_analysis_source_messages sm WHERE sm.draft_id=d.id)`,[req.params.projectId]);
    const previousContent=new Set(previousEvidence.rows.map((row)=>messageContentFingerprint(row.excerpt)));
    const seen=new Set();let duplicateMessageCount=0;
    const messages=parsedMessages.filter((message,index)=>{
      const fingerprint=parsedFingerprints[index];const contentFingerprint=messageContentFingerprint(message.content);
      if(seen.has(fingerprint)||savedFingerprints.has(fingerprint)||previousContent.has(contentFingerprint)){duplicateMessageCount+=1;return false;}
      seen.add(fingerprint);return true;
    });
    if(!messages.length)return res.status(409).json({error:'DUPLICATE_ANALYSIS_MESSAGES',message:`새 메시지가 없습니다. 중복으로 판별된 메시지 ${duplicateMessageCount}개를 기존 프로젝트 기록에서 찾았습니다.`});
    const items=mockAnalyze(messages);const sourceKind=messages.some((message)=>message.speaker)?'kakao':'meeting';
    const db=await requirePool().connect();let draftId;
    try{
      await db.query('BEGIN');
      const inserted=await db.query(`INSERT INTO record_analysis_drafts(project_id,created_by,original_name,source_kind,content_sha256,duplicate_message_count,mode,mode_label,status)
        VALUES($1,$2,$3,$4,$5,$6,'mock','Mock · 규칙 기반 v1','reviewing') RETURNING id`,[req.params.projectId,req.session.userId,safeName(originalName),sourceKind,digest,duplicateMessageCount]);
      draftId=inserted.rows[0].id;
      for(const message of messages)await db.query('INSERT INTO record_analysis_source_messages(draft_id,project_id,fingerprint,line_number) VALUES($1,$2,$3,$4)',[draftId,req.params.projectId,messageFingerprint(message),message.lineNumber]);
      for(const item of items){
        const saved=await db.query(`INSERT INTO record_analysis_items(draft_id,project_id,category,title,details,assignee_name,due_at,requirements,notes,next_step,confidence,uncertainty)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,[draftId,req.params.projectId,item.category,item.title,item.details,item.assigneeName,item.dueAt,item.requirements,item.notes,item.nextStep,item.confidence,item.uncertainty]);
        for(const evidence of item.evidence){if(evidence.excerpt)await db.query('INSERT INTO record_analysis_evidence(item_id,line_number,excerpt) VALUES($1,$2,$3)',[saved.rows[0].id,evidence.lineNumber,evidence.excerpt]);}
      }
      await db.query('COMMIT');
    }catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
    const draft=await analysisDraftDetail(draftId,req.params.projectId);
    res.status(201).json({draft,notice:`Mock 분석 결과입니다. 원문 파일은 저장하지 않았고 외부 AI API도 호출하지 않았습니다.${duplicateMessageCount?` 이전 기록과 겹치는 메시지 ${duplicateMessageCount}개를 제외했습니다.`:''}`});
  }catch(e){
    if(e instanceof KakaoCsvError)return res.status(400).json({error:'INVALID_KAKAO_CSV',message:e.message});
    if(e.code==='23505'&&String(e.constraint||'').includes('record_analysis_source_messages_project_id_fingerprint_key'))return res.status(409).json({error:'DUPLICATE_ANALYSIS_MESSAGES',message:'동일한 프로젝트 기록이 동시에 처리되었습니다. 기존 분석 초안을 확인해 주세요.'});
    handleDatabaseError(e,res);
  }
});
router.get('/analysis-drafts/:draftId',async(req,res)=>{
  try{const found=await requirePool().query('SELECT project_id FROM record_analysis_drafts WHERE id=$1',[req.params.draftId]);if(!found.rowCount||!await access(found.rows[0].project_id,req.session.userId))return res.status(404).json({error:'ANALYSIS_NOT_FOUND'});res.json({draft:await analysisDraftDetail(req.params.draftId,found.rows[0].project_id)});}catch(e){handleDatabaseError(e,res);}
});
router.patch('/analysis-drafts/:draftId/items/:itemId',async(req,res)=>{
  const b=req.body||{};
  try{
    const found=await requirePool().query(`SELECT i.*,d.project_id FROM record_analysis_items i JOIN record_analysis_drafts d ON d.id=i.draft_id WHERE d.id=$1 AND i.id=$2`,[req.params.draftId,req.params.itemId]);
    if(!found.rowCount||!await access(found.rows[0].project_id,req.session.userId))return res.status(404).json({error:'ANALYSIS_ITEM_NOT_FOUND'});
    const item=found.rows[0];if(item.status!=='proposed')return res.status(409).json({error:'ITEM_ALREADY_REVIEWED'});
    const textFields=['title','details','requirements','notes','nextStep'];
    for(const key of textFields){if(b[key]!==undefined&&(typeof b[key]!=='string'||b[key].length>({title:180,details:3000,requirements:5000,notes:3000,nextStep:1000}[key])))return res.status(400).json({error:'INVALID_ANALYSIS_EDIT'});}
    const dueAt=b.dueAt===undefined?item.due_at:(b.dueAt?new Date(b.dueAt):null);if(dueAt&&Number.isNaN(dueAt.getTime()))return res.status(400).json({error:'INVALID_DUE_DATE'});
    let assigneeId=b.assigneeId===undefined?item.assignee_id:(b.assigneeId||null);let assigneeName=item.assignee_name;
    if(assigneeId){const member=await requirePool().query('SELECT u.display_name FROM project_members pm JOIN users u ON u.id=pm.user_id WHERE pm.project_id=$1 AND pm.user_id=$2',[item.project_id,assigneeId]);if(!member.rowCount)return res.status(400).json({error:'INVALID_ASSIGNEE'});assigneeName=member.rows[0].display_name;}else if(b.assigneeId!==undefined)assigneeName=null;
    const updated = await requirePool().query(`UPDATE record_analysis_items SET title=$1,details=$2,assignee_name=$3,assignee_id=$4,due_at=$5,requirements=$6,notes=$7,next_step=$8 WHERE id=$9 AND status='proposed'`,[b.title??item.title,b.details??item.details,assigneeName,assigneeId,dueAt,b.requirements??item.requirements,b.notes??item.notes,b.nextStep??item.next_step,item.id]);
    if (!updated.rowCount) return res.status(409).json({ error: 'ITEM_ALREADY_REVIEWED' });
    res.json({draft:await analysisDraftDetail(req.params.draftId,item.project_id)});
  }catch(e){handleDatabaseError(e,res);}
});
router.post('/analysis-drafts/:draftId/task-comparisons',async(req,res)=>{
  const pool=requirePool();
  try{
    const found=await pool.query('SELECT project_id FROM record_analysis_drafts WHERE id=$1',[req.params.draftId]);
    if(!found.rowCount||!await access(found.rows[0].project_id,req.session.userId))return res.status(404).json({error:'ANALYSIS_NOT_FOUND'});
    const projectId=found.rows[0].project_id;
    const [candidateRows,taskRows]=await Promise.all([
      pool.query(`SELECT i.*, (SELECT json_agg(json_build_object('lineNumber',e.line_number,'excerpt',e.excerpt) ORDER BY e.id) FROM record_analysis_evidence e WHERE e.item_id=i.id) evidence,
          (SELECT count(*)::int FROM project_members pm JOIN users u ON u.id=pm.user_id WHERE pm.project_id=i.project_id AND lower(u.display_name)=lower(i.assignee_name)) AS assignee_matches,
          (SELECT min(pm.user_id::text)::uuid FROM project_members pm JOIN users u ON u.id=pm.user_id WHERE pm.project_id=i.project_id AND lower(u.display_name)=lower(i.assignee_name)) AS resolved_assignee_id
        FROM record_analysis_items i WHERE i.draft_id=$1 AND i.category='task' AND (i.status IN ('proposed','approved') OR EXISTS(SELECT 1 FROM record_analysis_task_reviews rr WHERE rr.item_id=i.id)) ORDER BY i.created_at,i.id`,[req.params.draftId]),
      pool.query(`SELECT t.*,u.display_name AS assignee_name FROM tasks t LEFT JOIN users u ON u.id=t.assignee_id WHERE t.project_id=$1 ORDER BY t.due_at,t.created_at`,[projectId])
    ]);
    const reviews=[];
    for(const row of candidateRows.rows){
      if(row.status==='rejected'){
        const prior=await pool.query('SELECT * FROM record_analysis_task_reviews WHERE item_id=$1',[row.id]);
        if(prior.rowCount)reviews.push({...prior.rows[0],item:row,alreadyApplied:false});
        continue;
      }
      if(row.status==='approved'&&row.resulting_task_id){
        const prior=await pool.query(`INSERT INTO record_analysis_task_reviews(item_id,project_id,status,comparison_type,selected_action,target_task_id)
          VALUES($1,$2,'already_applied','already_applied','already_applied',$3) ON CONFLICT(item_id) DO NOTHING RETURNING *`,[row.id,projectId,row.resulting_task_id]);
        const review=prior.rows[0]|| (await pool.query('SELECT * FROM record_analysis_task_reviews WHERE item_id=$1',[row.id])).rows[0];
        reviews.push({...review,item:row,alreadyApplied:review.status==='already_applied'});continue;
      }
      const input={...row,assignee_id:row.assignee_id||(Number(row.assignee_matches)===1?row.resolved_assignee_id:null),assignee_display_name:row.assignee_name};
      if (!row.analysis_metadata) row.assignee_id=input.assignee_id;
      row.assignee_display_name=input.assignee_display_name;
      const comparison=compareTaskCandidate(input,taskRows.rows,row.evidence||[]);
      const saved=await pool.query(`INSERT INTO record_analysis_task_reviews(item_id,project_id,status,comparison_type,candidate_matches)
        VALUES($1,$2,'pending',$3,$4::jsonb)
        ON CONFLICT(item_id) DO UPDATE SET comparison_type=EXCLUDED.comparison_type,candidate_matches=EXCLUDED.candidate_matches,updated_at=now()
        WHERE record_analysis_task_reviews.status='pending' RETURNING *`,[row.id,projectId,comparison.type,JSON.stringify(comparison.candidates)]);
      const review=saved.rows[0]||(await pool.query('SELECT * FROM record_analysis_task_reviews WHERE item_id=$1',[row.id])).rows[0];
      reviews.push({...review,item:row,comparison,assigneeNeedsConfirmation: row.analysis_metadata ? !row.assignee_id : Boolean(row.assignee_name&&Number(row.assignee_matches)!==1)});
    }
    res.json({reviews,notice:'기존 업무와 비교했습니다. 프로젝트 관리자가 승인하면 선택한 변경이 반영됩니다.'});
  }catch(e){handleDatabaseError(e,res);}
});
router.get('/analysis-drafts/:draftId/history-diff',async(req,res)=>{
  try{
    const pool=requirePool();const current=await pool.query('SELECT id,project_id,original_name,created_at,duplicate_message_count FROM record_analysis_drafts WHERE id=$1',[req.params.draftId]);
    if(!current.rowCount||!await access(current.rows[0].project_id,req.session.userId))return res.status(404).json({error:'ANALYSIS_NOT_FOUND'});
    const draft=current.rows[0];const previous=await pool.query(`SELECT id,original_name,created_at FROM record_analysis_drafts
      WHERE project_id=$1 AND (created_at<$2 OR (created_at=$2 AND id<$3)) ORDER BY created_at DESC,id DESC LIMIT 1`,[draft.project_id,draft.created_at,draft.id]);
    if(!previous.rowCount)return res.json({previousDraft:null,changes:[],duplicateMessageCount:draft.duplicate_message_count,notice:'이 프로젝트에 비교할 이전 분석 기록이 없습니다.'});
    const [currentItems,previousItems]=await Promise.all([req.params.draftId,previous.rows[0].id].map((id)=>pool.query(`SELECT i.id,i.category,i.title,i.details,i.assignee_name,i.due_at,i.requirements,i.confidence,i.uncertainty,
      (SELECT json_agg(e.excerpt ORDER BY e.id) FROM record_analysis_evidence e WHERE e.item_id=i.id) AS evidence
      FROM record_analysis_items i WHERE i.draft_id=$1 ORDER BY i.created_at,i.id`,[id])));
    const older=previousItems.rows.map((item)=>({...item,text:[item.details,item.requirements,...(item.evidence||[])].filter(Boolean).join(' ')}));
    const changes=currentItems.rows.map((item)=>{
      const text=[item.details,item.requirements,...(item.evidence||[])].filter(Boolean).join(' ');
      const matches=older.filter((candidate)=>candidate.category===item.category).map((candidate)=>({...candidate,score:Number(textSimilarity(text,candidate.text).toFixed(3))})).sort((a,b)=>b.score-a.score);
      const match=matches[0];const fields=match?{
        assigneeChanged:Boolean(item.assignee_name||match.assignee_name)&&String(item.assignee_name||'').normalize('NFKC')!==String(match.assignee_name||'').normalize('NFKC'),
        dueDateChanged:Boolean(item.due_at&&match.due_at&&new Date(item.due_at).getTime()!==new Date(match.due_at).getTime()),
        contentChanged:match.score<0.82
      }:null;
      return {itemId:item.id,category:item.category,title:item.title,details:item.details,confidence:item.confidence,uncertainty:item.uncertainty,
        classification:!match||match.score<0.16?'new':fields?.assigneeChanged||fields?.dueDateChanged||fields?.contentChanged?'changed':'similar',uncertain:!match||match.score<0.32||item.confidence==='low',
        previous:match?{id:match.id,title:match.title,details:match.details,assigneeName:match.assignee_name,dueAt:match.due_at,score:match.score}:null,fields};
    });
    res.json({previousDraft:previous.rows[0],changes,duplicateMessageCount:draft.duplicate_message_count,notice:'이 차이는 규칙 기반 Mock 참고 정보입니다. 이전 내용을 자동 수정하지 않습니다.'});
  }catch(e){handleDatabaseError(e,res);}
});
function candidateDeadline(item) {
  const metadata = item.analysis_metadata;
  if (metadata?.datePrecision === 'date' && item.due_at && Date.parse(metadata.resolvedAt) === Date.parse(item.due_at)) {
    return null;
  }
  return item.due_at;
}

router.post('/analysis-drafts/:draftId/task-comparisons/:itemId/apply',async(req,res)=>{
  const pool=requirePool();const client=await pool.connect();
  try{
    await client.query('BEGIN');
    const found=await client.query(`SELECT i.*,d.project_id,r.status AS review_status,r.candidate_matches
      FROM record_analysis_items i JOIN record_analysis_drafts d ON d.id=i.draft_id
      JOIN record_analysis_task_reviews r ON r.item_id=i.id AND r.project_id=d.project_id
      WHERE d.id=$1 AND i.id=$2 AND i.category='task' FOR UPDATE OF i,r`,[req.params.draftId,req.params.itemId]);
    if(!found.rowCount){await client.query('ROLLBACK');return res.status(404).json({error:'TASK_COMPARISON_NOT_FOUND'});}
    const item=found.rows[0];const member=await client.query('SELECT role FROM project_members WHERE project_id=$1 AND user_id=$2',[item.project_id,req.session.userId]);
    if(!member.rowCount){await client.query('ROLLBACK');return res.status(404).json({error:'TASK_COMPARISON_NOT_FOUND'});}
    if(!['owner','admin'].includes(member.rows[0].role)){await client.query('ROLLBACK');return res.status(403).json({error:'FORBIDDEN',message:'비교 결과 반영은 프로젝트 관리자만 승인할 수 있습니다.'});}
    if(item.status==='approved'&&item.resulting_task_id){await client.query('ROLLBACK');return res.status(409).json({error:'ALREADY_APPLIED',message:'STEP 4에서 이미 반영한 업무 후보입니다.'});}
    if(item.status!=='proposed'||item.review_status!=='pending'){await client.query('ROLLBACK');return res.status(409).json({error:'TASK_COMPARISON_ALREADY_REVIEWED'});}
    const action=req.body?.action;if(!['create','update','ignore'].includes(action)){await client.query('ROLLBACK');return res.status(400).json({error:'INVALID_COMPARISON_ACTION'});}
    if(action==='ignore'){
      await client.query(`UPDATE record_analysis_task_reviews SET status='ignored',selected_action='ignore',reviewed_by=$1,reviewed_at=now(),updated_at=now() WHERE item_id=$2`,[req.session.userId,item.id]);
      await client.query("UPDATE record_analysis_items SET status='rejected',reviewed_by=$1,reviewed_at=now() WHERE id=$2",[req.session.userId,item.id]);
      await client.query(`UPDATE record_analysis_drafts SET status=CASE WHEN EXISTS(SELECT 1 FROM record_analysis_items WHERE draft_id=$1 AND status='proposed') THEN 'reviewing' ELSE 'reviewed' END WHERE id=$1`,[req.params.draftId]);
      await client.query('COMMIT');return res.json({status:'ignored'});
    }
    const body=req.body||{};let taskId;let before=null;let after;
    if(action==='create'){
      const title=typeof body.title==='string'?body.title.trim():'';const description=typeof body.description==='string'?body.description:item.details;const requirements=typeof body.requirements==='string'?body.requirements:item.requirements;
      const dueAt=body.dueAt?new Date(body.dueAt):candidateDeadline(item);
      const assigneeId=body.assigneeId===undefined ? item.assignee_id : body.assigneeId||null;
      if(!title||title.length>160||description.length>5000||requirements.length>5000||!dueAt||Number.isNaN(new Date(dueAt).getTime())){await client.query('ROLLBACK');return res.status(400).json({error:'INVALID_NEW_TASK',message:'업무명과 유효한 마감일을 입력해 주세요.'});}
      if(assigneeId){const valid=await client.query('SELECT 1 FROM project_members WHERE project_id=$1 AND user_id=$2',[item.project_id,assigneeId]);if(!valid.rowCount){await client.query('ROLLBACK');return res.status(400).json({error:'INVALID_ASSIGNEE'});}}
      const created=await client.query(`INSERT INTO tasks(project_id,title,description,requirements,assignee_id,due_at,created_by)
        VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,[item.project_id,title,description,requirements,assigneeId,dueAt,req.session.userId]);
      after=created.rows[0];taskId=after.id;
    }else{
      const targetId=body.targetTaskId;const matched=(item.candidate_matches||[]).find((candidate)=>candidate.taskId===targetId);
      if(!matched){await client.query('ROLLBACK');return res.status(400).json({error:'TASK_NOT_IN_COMPARISON',message:'비교 결과에 포함된 이 프로젝트의 업무만 선택할 수 있습니다.'});}
      if(!matched.possibleDuplicate){await client.query('ROLLBACK');return res.status(400).json({error:'MATCH_TOO_UNCERTAIN',message:'중복 가능성이 충분하지 않아 기존 업무 수정 대신 새 업무 생성 또는 무시를 선택해 주세요.'});}
      const current=await client.query('SELECT * FROM tasks WHERE id=$1 AND project_id=$2 FOR UPDATE',[targetId,item.project_id]);
      if(!current.rowCount){await client.query('ROLLBACK');return res.status(404).json({error:'TASK_NOT_FOUND'});}
      const task=current.rows[0];if(new Date(matched.updatedAt).getTime()!==new Date(task.updated_at).getTime()){await client.query('ROLLBACK');return res.status(409).json({error:'TASK_CHANGED_SINCE_COMPARISON',message:'기존 업무가 비교 후 변경되었습니다. 다시 비교해 주세요.'});}
      const fields=Array.isArray(body.fields)?[...new Set(body.fields)]:[];const allowed=new Set(['title','description','requirements','assigneeId','dueAt']);
      if(!fields.length||fields.some((field)=>!allowed.has(field))){await client.query('ROLLBACK');return res.status(400).json({error:'INVALID_UPDATE_FIELDS'});}
      const values={title:task.title,description:task.description,requirements:task.requirements,assigneeId:task.assignee_id,dueAt:task.due_at};
      if(fields.includes('title'))values.title=typeof body.title==='string'?body.title.trim():'';
      if(fields.includes('description'))values.description=typeof body.description==='string'?body.description:item.details;
      if(fields.includes('requirements'))values.requirements=typeof body.requirements==='string'?body.requirements:item.requirements;
      if(fields.includes('assigneeId'))values.assigneeId=body.assigneeId||null;
      if(fields.includes('dueAt'))values.dueAt=body.dueAt?new Date(body.dueAt):candidateDeadline(item);
      if(!values.title||values.title.length>160||values.description.length>5000||values.requirements.length>5000||!values.dueAt||Number.isNaN(new Date(values.dueAt).getTime())){await client.query('ROLLBACK');return res.status(400).json({error:'INVALID_TASK_UPDATE'});}
      if(values.assigneeId){const valid=await client.query('SELECT 1 FROM project_members WHERE project_id=$1 AND user_id=$2',[item.project_id,values.assigneeId]);if(!valid.rowCount){await client.query('ROLLBACK');return res.status(400).json({error:'INVALID_ASSIGNEE'});}}
      before={id:task.id,title:task.title,description:task.description,requirements:task.requirements,assigneeId:task.assignee_id,dueAt:task.due_at,status:task.status,updatedAt:task.updated_at};
      const updated=await client.query(`UPDATE tasks SET title=$1,description=$2,requirements=$3,assignee_id=$4,due_at=$5,updated_at=now() WHERE id=$6 AND project_id=$7 RETURNING *`,[values.title,values.description,values.requirements,values.assigneeId,values.dueAt,targetId,item.project_id]);
      after=updated.rows[0];taskId=after.id;
    }
    const afterSnapshot={id:after.id,title:after.title,description:after.description,requirements:after.requirements,assigneeId:after.assignee_id,dueAt:after.due_at,status:after.status,updatedAt:after.updated_at};
    await client.query(`UPDATE record_analysis_task_reviews SET status='applied',selected_action=$1,target_task_id=$2,before_snapshot=$3::jsonb,after_snapshot=$4::jsonb,reviewed_by=$5,reviewed_at=now(),applied_at=now(),updated_at=now() WHERE item_id=$6`,[action,taskId,before?JSON.stringify(before):null,JSON.stringify(afterSnapshot),req.session.userId,item.id]);
    await client.query("UPDATE record_analysis_items SET status='approved',reviewed_by=$1,reviewed_at=now(),resulting_task_id=$2 WHERE id=$3",[req.session.userId,taskId,item.id]);
    await client.query(`UPDATE record_analysis_drafts SET status=CASE WHEN EXISTS(SELECT 1 FROM record_analysis_items WHERE draft_id=$1 AND status='proposed') THEN 'reviewing' ELSE 'reviewed' END WHERE id=$1`,[req.params.draftId]);
    await client.query('COMMIT');res.json({status:'applied',action,task:afterSnapshot,before});
  }catch(e){try{await client.query('ROLLBACK')}catch{};handleDatabaseError(e,res);}finally{client.release();}
});
router.post('/analysis-drafts/:draftId/items/:itemId/review',async(req,res)=>{
  const decision=req.body?.decision;
  if(!['approve','reject'].includes(decision))return res.status(400).json({error:'INVALID_REVIEW_DECISION'});
  const pool=requirePool();const client=await pool.connect();
  try{
    await client.query('BEGIN');
    const found=await client.query(`SELECT i.*,d.project_id FROM record_analysis_items i JOIN record_analysis_drafts d ON d.id=i.draft_id WHERE d.id=$1 AND i.id=$2 FOR UPDATE`,[req.params.draftId,req.params.itemId]);
    if(!found.rowCount){await client.query('ROLLBACK');return res.status(404).json({error:'ANALYSIS_ITEM_NOT_FOUND'});}
    const item=found.rows[0];const member=await client.query('SELECT role FROM project_members WHERE project_id=$1 AND user_id=$2',[item.project_id,req.session.userId]);
    if(!member.rowCount){await client.query('ROLLBACK');return res.status(404).json({error:'ANALYSIS_ITEM_NOT_FOUND'});}
    if(!['owner','admin'].includes(member.rows[0].role)){await client.query('ROLLBACK');return res.status(403).json({error:'FORBIDDEN',message:'분석 결과 반영은 프로젝트 관리자만 승인할 수 있습니다.'});}
    if(item.status!=='proposed'){await client.query('ROLLBACK');return res.status(409).json({error:'ITEM_ALREADY_REVIEWED'});}
    let taskId=null;
    if(decision==='approve'&&item.category==='task'){
      const comparison=await client.query('SELECT status FROM record_analysis_task_reviews WHERE item_id=$1',[item.id]);
      if(comparison.rowCount){await client.query('ROLLBACK');return res.status(409).json({error:'USE_TASK_COMPARISON_REVIEW',message:'STEP 5 비교 검토를 통해 승인해 주세요.'});}
      if(!candidateDeadline(item)){await client.query('ROLLBACK');return res.status(400).json({error:'TASK_DUE_DATE_REQUIRED',message:'업무 후보를 승인하기 전에 마감일을 입력해 주세요.'});}
      if(item.assignee_id){const assigned=await client.query('SELECT 1 FROM project_members WHERE project_id=$1 AND user_id=$2',[item.project_id,item.assignee_id]);if(!assigned.rowCount){await client.query('ROLLBACK');return res.status(400).json({error:'INVALID_ASSIGNEE'});}}
      const created=await client.query(`INSERT INTO tasks(project_id,title,description,requirements,assignee_id,due_at,created_by)
        VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`,[item.project_id,item.title,item.details,item.requirements,item.assignee_id,item.due_at,req.session.userId]);taskId=created.rows[0].id;
    }
    await client.query('UPDATE record_analysis_items SET status=$1,reviewed_by=$2,reviewed_at=now(),resulting_task_id=$3 WHERE id=$4',[decision==='approve'?'approved':'rejected',req.session.userId,taskId,item.id]);
    await client.query(`UPDATE record_analysis_drafts SET status=CASE WHEN EXISTS(SELECT 1 FROM record_analysis_items WHERE draft_id=$1 AND status='proposed') THEN 'reviewing' ELSE 'reviewed' END WHERE id=$1`,[req.params.draftId]);
    await client.query('COMMIT');
    res.json({draft:await analysisDraftDetail(req.params.draftId,item.project_id),createdTaskId:taskId});
  }catch(e){try{await client.query('ROLLBACK')}catch{};handleDatabaseError(e,res);}finally{client.release();}
});

router.get('/projects/:projectId/records',projectIdParam,async(req,res)=>{try{if(!await access(req.params.projectId,req.session.userId))return res.status(404).json({error:'PROJECT_NOT_FOUND'});const r=await requirePool().query('SELECT id,original_name,byte_size,status,retention_state,created_at FROM collaboration_records WHERE project_id=$1 ORDER BY created_at DESC',[req.params.projectId]);res.json({records:r.rows});}catch(e){handleDatabaseError(e,res);}});
router.get('/projects/:projectId/storage-usage',projectIdParam,async(req,res)=>{try{if(!await access(req.params.projectId,req.session.userId))return res.status(404).json({error:'PROJECT_NOT_FOUND'});res.json(await usageForProject(req.params.projectId));}catch(e){handleDatabaseError(e,res);}});
router.post('/projects/:projectId/records/uploads',projectIdParam,async(req,res)=>{
  const { originalName, byteSize, mimeType, sha256 } = req.body||{}; const ext=path.extname(String(originalName||'')).toLowerCase();
  if(!recordExt.has(ext)||!Number.isInteger(byteSize)||byteSize<1||byteSize>MAX_RECORD_BYTES||!['text/plain','text/markdown','application/octet-stream'].includes(mimeType)||! /^[a-f0-9]{64}$/.test(sha256||''))return res.status(400).json({error:'INVALID_UPLOAD',message:'TXT/MD 파일, 2MB 이하, SHA-256 정보를 확인해 주세요.'});
  try{
    if(!await access(req.params.projectId,req.session.userId))return res.status(404).json({error:'PROJECT_NOT_FOUND'});
    if(!storageConfig()){const error=new Error('Supabase Storage is not configured');error.code='OBJECT_STORAGE_REQUIRED';throw error;}
    const duplicate=await requirePool().query('SELECT id FROM collaboration_records WHERE project_id=$1 AND sha256=$2',[req.params.projectId,sha256]);if(duplicate.rowCount)return res.status(409).json({error:'DUPLICATE_FILE',recordId:duplicate.rows[0].id,message:'이미 업로드된 파일입니다.'});
    const objectKey=`${req.params.projectId}/records/${randomUUID()}${ext}`;
    const intentId=await reserveUpload({projectId:req.params.projectId,userId:req.session.userId,kind:'record',originalName,byteSize,mimeType,digest:sha256,objectKey});
    let signed;
    try { signed=await signedUploadResponse(objectKey); } catch(e) { await failIntent(intentId,objectKey); throw e; }
    res.status(201).json({uploadId:intentId,...signed});
  }catch(e){if(storageLimitError(e,res))return;handleDatabaseError(e,res);}
});
router.post('/records/uploads/:uploadId/complete',async(req,res)=>{
  const pool=requirePool();let objectKey;
  try{
    const found=await pool.query("UPDATE storage_upload_intents SET state='processing' WHERE id=$1 AND user_id=$2 AND kind='record' AND state='pending' AND expires_at>now() RETURNING *",[req.params.uploadId,req.session.userId]);
    if(!found.rowCount){const previous=await pool.query('SELECT state FROM storage_upload_intents WHERE id=$1 AND user_id=$2',[req.params.uploadId,req.session.userId]);return res.status(previous.rows[0]?.state==='completed'?409:404).json({error:previous.rows[0]?.state==='completed'?'UPLOAD_ALREADY_COMPLETED':'UPLOAD_NOT_FOUND',message:'업로드 요청이 이미 처리되었거나 만료되었습니다.'});}
    const intent=found.rows[0]; objectKey=intent.object_key;
    if(!await access(intent.project_id,req.session.userId)){await failIntent(intent.id,objectKey);return res.status(404).json({error:'PROJECT_NOT_FOUND'});}
    const info=await objectInfo(objectKey);if(!info||Number(info.metadata?.size??info.metadata?.contentLength)!==Number(intent.byte_size)||info.metadata?.mimetype&&info.metadata.mimetype!==intent.mime_type){await failIntent(intent.id,objectKey);return res.status(400).json({error:'UPLOAD_INCOMPLETE',message:'업로드된 파일 크기 또는 형식을 확인할 수 없습니다.'});}
    const bytes=await downloadObject(objectKey);if(bytes.length!==Number(intent.byte_size)||sha(bytes)!==intent.sha256){await failIntent(intent.id,objectKey);return res.status(400).json({error:'UPLOAD_INTEGRITY_FAILED',message:'파일 크기 또는 체크섬이 일치하지 않습니다.'});}
    const text=bytes.toString('utf8');if(!text.trim()){await failIntent(intent.id,objectKey);return res.status(400).json({error:'EMPTY_RECORD',message:'빈 기록 파일은 저장할 수 없습니다.'});}
    const messages=parseRecordMessages(text,path.extname(intent.original_name).toLowerCase());
    const db=await pool.connect();let overlaps=0;
    try{
      await db.query('BEGIN');
      const ins=await db.query(`INSERT INTO collaboration_records(project_id,uploaded_by,original_name,sha256,object_key,byte_size,mime_type) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,original_name,byte_size,status,retention_state,created_at`,[intent.project_id,intent.user_id,intent.original_name,intent.sha256,intent.object_key,intent.byte_size,intent.mime_type]);
      const record=ins.rows[0];
      for(const m of messages){
        const fingerprint=messageFingerprint(m);
        const saved=await db.query(`INSERT INTO collaboration_messages(record_id,speaker,occurred_at,content,fingerprint,line_number) VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,[record.id,m.speaker,m.occurredAt,m.content,fingerprint,m.lineNumber]);
        const canonical=await db.query(`INSERT INTO project_message_fingerprints(project_id,fingerprint,first_message_id) VALUES($1,$2,$3) ON CONFLICT(project_id,fingerprint) DO NOTHING RETURNING first_message_id`,[intent.project_id,fingerprint,saved.rows[0].id]);
        if(!canonical.rowCount){
          const existing=await db.query('SELECT first_message_id FROM project_message_fingerprints WHERE project_id=$1 AND fingerprint=$2',[intent.project_id,fingerprint]);
          await db.query('UPDATE collaboration_messages SET is_duplicate=true,duplicate_of_message_id=$1 WHERE id=$2',[existing.rows[0].first_message_id,saved.rows[0].id]);
          overlaps++;
        }
      }
      await db.query('UPDATE collaboration_records SET evidence_verified_at=now() WHERE id=$1',[record.id]);
      await db.query("UPDATE storage_upload_intents SET state='completed',completed_at=now() WHERE id=$1 AND state='processing'",[intent.id]);
      await db.query('COMMIT');
      res.status(201).json({record:{...record,parsedMessages:messages.length,overlappingMessages:overlaps}});
    }catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
  }catch(e){
    if(objectKey)await failIntent(req.params.uploadId,objectKey);
    if(e.code==='23505')return res.status(409).json({error:'DUPLICATE_FILE',message:'같은 파일이 이미 업로드되었습니다.'});
    handleDatabaseError(e,res);
  }
});
router.post('/uploads/:uploadId/cancel',async(req,res)=>{try{const result=await requirePool().query("UPDATE storage_upload_intents SET state='processing' WHERE id=$1 AND user_id=$2 AND state='pending' RETURNING object_key",[req.params.uploadId,req.session.userId]);if(!result.rowCount)return res.status(204).end();await deleteObject(result.rows[0].object_key);await requirePool().query("UPDATE storage_upload_intents SET state='failed' WHERE id=$1 AND state='processing'",[req.params.uploadId]);res.status(204).end();}catch(e){handleDatabaseError(e,res);}});

router.get('/tasks/:taskId/submissions',async(req,res)=>{try{const task=await taskAccess(req.params.taskId,req.session.userId);if(!task)return res.status(404).json({error:'TASK_NOT_FOUND'});const files=await requirePool().query(`SELECT s.id,s.submitted_by,u.display_name,s.original_name,s.byte_size,s.submitted_at,s.is_late,'file' AS submission_type FROM task_submissions s JOIN users u ON u.id=s.submitted_by WHERE s.task_id=$1`,[task.id]);const links=await requirePool().query(`SELECT l.id,l.submitted_by,u.display_name,l.url AS original_name,0::bigint AS byte_size,l.submitted_at,l.is_late,'link' AS submission_type FROM task_submission_links l JOIN users u ON u.id=l.submitted_by WHERE l.task_id=$1`,[task.id]);const submissions=[...files.rows,...links.rows].sort((a,b)=>new Date(b.submitted_at)-new Date(a.submitted_at));res.json({submissions,deadline:task.due_at});}catch(e){handleDatabaseError(e,res);}});

router.post('/tasks/:taskId/submission-uploads',async(req,res)=>{
  const {originalName,byteSize,mimeType,sha256}=req.body||{};const ext=path.extname(String(originalName||'')).toLowerCase();
  if(!deliverableExt.has(ext)||!deliverableTypes.has(mimeType)||!Number.isInteger(byteSize)||byteSize<1||byteSize>MAX_SUBMISSION_BYTES||! /^[a-f0-9]{64}$/.test(sha256||''))return res.status(400).json({error:'INVALID_UPLOAD',message:'PDF/PPTX/DOCX 파일은 50MB 이하여야 합니다.'});
  try{const task=await taskAccess(req.params.taskId,req.session.userId);if(!task)return res.status(404).json({error:'TASK_NOT_FOUND'});if(!['owner','admin'].includes(task.role)&&task.assignee_id&&task.assignee_id!==req.session.userId)return res.status(403).json({error:'FORBIDDEN'});if(!storageConfig()){const error=new Error('Supabase Storage is not configured');error.code='OBJECT_STORAGE_REQUIRED';throw error;}
    const key=`${task.project_id}/submissions/${task.id}/${randomUUID()}${ext}`;const intentId=await reserveUpload({projectId:task.project_id,taskId:task.id,userId:req.session.userId,kind:'submission',originalName,byteSize,mimeType,digest:sha256,objectKey:key});
    let signed;try{signed=await signedUploadResponse(key)}catch(e){await failIntent(intentId,key);throw e;}res.status(201).json({uploadId:intentId,...signed});
  }catch(e){if(storageLimitError(e,res))return;handleDatabaseError(e,res);}
});
router.post('/submission-uploads/:uploadId/complete',async(req,res)=>{
  const pool=requirePool();let objectKey;
  try{const found=await pool.query("UPDATE storage_upload_intents SET state='processing' WHERE id=$1 AND user_id=$2 AND kind='submission' AND state='pending' AND expires_at>now() RETURNING *",[req.params.uploadId,req.session.userId]);if(!found.rowCount){const previous=await pool.query('SELECT state FROM storage_upload_intents WHERE id=$1 AND user_id=$2',[req.params.uploadId,req.session.userId]);return res.status(previous.rows[0]?.state==='completed'?409:404).json({error:previous.rows[0]?.state==='completed'?'UPLOAD_ALREADY_COMPLETED':'UPLOAD_NOT_FOUND'});}const intent=found.rows[0];objectKey=intent.object_key;
    const task=await taskAccess(intent.task_id,req.session.userId);if(!task){await failIntent(intent.id,objectKey);return res.status(404).json({error:'TASK_NOT_FOUND'});}if(!['owner','admin'].includes(task.role)&&task.assignee_id&&task.assignee_id!==req.session.userId){await failIntent(intent.id,objectKey);return res.status(403).json({error:'FORBIDDEN'});}
    const info=await objectInfo(objectKey);if(!info||Number(info.metadata?.size??info.metadata?.contentLength)!==Number(intent.byte_size)||info.metadata?.mimetype&&info.metadata.mimetype!==intent.mime_type){await failIntent(intent.id,objectKey);return res.status(400).json({error:'UPLOAD_INCOMPLETE',message:'업로드된 파일 크기 또는 형식을 확인할 수 없습니다.'});}
    const db=await pool.connect();
    try{await db.query('BEGIN');const result=await db.query(`INSERT INTO task_submissions(task_id,submitted_by,original_name,object_key,sha256,byte_size,mime_type,submitted_at,is_late) VALUES($1,$2,$3,$4,$5,$6,$7,now(),now()>$8) RETURNING id,original_name,byte_size,submitted_at,is_late`,[task.id,req.session.userId,intent.original_name,objectKey,intent.sha256,intent.byte_size,intent.mime_type,task.due_at]);await db.query("UPDATE storage_upload_intents SET state='completed',completed_at=now() WHERE id=$1 AND state='processing'",[intent.id]);await db.query('COMMIT');res.status(201).json({submission:{...result.rows[0],submission_type:'file'}});}catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
  }catch(e){if(objectKey)await failIntent(req.params.uploadId,objectKey);handleDatabaseError(e,res);}
});
router.post('/tasks/:taskId/submission-links',async(req,res)=>{const url=typeof req.body?.url==='string'?req.body.url.trim():'';if(!validLink(url))return res.status(400).json({error:'INVALID_LINK',message:'접근 가능한 HTTPS 공유 링크를 입력해 주세요.'});try{const task=await taskAccess(req.params.taskId,req.session.userId);if(!task)return res.status(404).json({error:'TASK_NOT_FOUND'});if(!['owner','admin'].includes(task.role)&&task.assignee_id&&task.assignee_id!==req.session.userId)return res.status(403).json({error:'FORBIDDEN'});const result=await requirePool().query(`INSERT INTO task_submission_links(task_id,submitted_by,url,is_late) VALUES($1,$2,$3,now()>$4) RETURNING id,url,submitted_at,is_late`,[task.id,req.session.userId,url,task.due_at]);res.status(201).json({submission:{...result.rows[0],submission_type:'link'}});}catch(e){handleDatabaseError(e,res);}});
router.get('/submissions/:submissionId/download',async(req,res)=>{try{const r=await requirePool().query(`SELECT s.object_key,s.original_name FROM task_submissions s JOIN tasks t ON t.id=s.task_id JOIN project_members pm ON pm.project_id=t.project_id AND pm.user_id=$2 WHERE s.id=$1`,[req.params.submissionId,req.session.userId]);if(!r.rowCount)return res.status(404).json({error:'FILE_NOT_FOUND'});const url=await signedDownloadUrl(r.rows[0].object_key,r.rows[0].original_name);res.redirect(302,url);}catch(e){handleDatabaseError(e,res);}});
module.exports=router;
module.exports.parseRecordMessages=parseRecordMessages;
module.exports.messageFingerprint=messageFingerprint;
module.exports.analysisInput = analysisInput;
