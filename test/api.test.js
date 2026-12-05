const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const request = require('supertest');
const app = require('../src/app');
const { pool } = require('../src/db/pool');
const { getSetupStatus } = require('../src/config');
const { storageConfig } = require('../src/storage');

const setup = getSetupStatus();

test('React routes serve the built SPA while legacy pages remain available', async (context) => {
  if (!fs.existsSync(path.join(__dirname, '../dist/index.html'))) {
    context.skip('Run npm run build before checking React routes.');
    return;
  }
  for (const route of ['/', '/app', '/login', '/forgot-password', '/reset-password', '/app/home', '/app/tasks', '/app/roadmap', '/app/records', '/app/assistant', '/app/letters', '/app/settings', '/app/personal', '/app/project', '/app/notifications', '/app/guide']) {
    const response = await request(app).get(route);
    assert.equal(response.status, 200, `${route} should serve the React app`);
    assert.match(response.text, /app-assets\/index-.*\.js/);
  }
  const legacy = await request(app).get('/login.html');
  assert.equal(legacy.status, 200);
  assert.match(legacy.text, /회원가입/);
});

test('health and login screen explain missing setup without exposing secrets', async () => {
  const health = await request(app).get('/api/health');
  assert.ok([200, 503].includes(health.status));
  assert.equal(typeof health.body.database.configured, 'boolean');
  assert.equal(typeof health.body.session.configured, 'boolean');
  assert.equal(JSON.stringify(health.body).includes(process.env.DATABASE_URL || '\u0000'), false);

  const login = await request(app).get('/login.html');
  assert.equal(login.status, 200);
  assert.match(login.text, /회원가입/);
  const protectedHome = await request(app).get('/legacy');
  assert.equal(protectedHome.status, 200);
  assert.match(protectedHome.text, /id="login-form"/);
  assert.doesNotMatch(protectedHome.text, /id="app-shell"/);

  if (!setup.databaseConfigured || !setup.sessionConfigured) {
    const registration = await request(app).post('/api/auth/register').send({
      displayName: '테스트', email: 'test@example.com', password: 'a-long-test-password'
    });
    assert.equal(registration.status, 503);
    assert.ok(['DATABASE_URL_REQUIRED', 'SESSION_SECRET_REQUIRED'].includes(registration.body.error));
  }
});

test('Neon auth, session, project, invite and membership flow', async (context) => {
  if (!setup.databaseConfigured || !setup.sessionConfigured || !pool) {
    context.skip('Set DATABASE_URL and a 32+ byte SESSION_SECRET, then run npm run db:migrate.');
    return;
  }

  const health = await request(app).get('/api/health');
  if (health.status !== 200 || !health.body.database.migrated) {
    context.skip('Neon must be reachable and migrations must be applied before integration tests.');
    return;
  }

  const suffix = randomUUID();
  const ownerEmail = `owner-${suffix}@example.test`;
  const memberEmail = `member-${suffix}@example.test`;
  const password = 'team-project-test-password';
  const owner = request.agent(app);
  const member = request.agent(app);
  let ownerId;
  let memberId;
  let projectId;
  let isolatedProjectId;
  let taskId;

  try {
    const unauthenticated = await member.get('/api/auth/me');
    assert.equal(unauthenticated.status, 401);

    const registration = await owner.post('/api/auth/register').send({
      displayName: '도윤', email: ownerEmail, password
    });
    assert.equal(registration.status, 201);
    ownerId = registration.body.user.id;
    const sessionCookie = registration.headers['set-cookie']?.[0] || '';
    assert.match(sessionCookie.toLowerCase(), /httponly/);
    assert.match(sessionCookie.toLowerCase(), /samesite=lax/);
    if (process.env.NODE_ENV === 'production' || process.env.VERCEL) {
      assert.match(sessionCookie.toLowerCase(), /; secure/);
    }

    const persistedSession = await owner.get('/api/auth/me');
    assert.equal(persistedSession.status, 200);
    assert.equal(persistedSession.body.user.id, ownerId);
    const authenticatedHome = await owner.get('/legacy');
    assert.equal(authenticatedHome.status, 200);
    assert.match(authenticatedHome.text, /id="app-shell"/);
    const storedSession = await pool.query('SELECT count(*)::int AS count FROM sessions WHERE user_id = $1 AND expire > now()', [ownerId]);
    assert.ok(storedSession.rows[0].count > 0);

    const login = request.agent(app);
    const loginResponse = await login.post('/api/auth/login').send({ email: ownerEmail, password });
    assert.equal(loginResponse.status, 200);
    assert.equal((await login.get('/api/auth/me')).body.user.id, ownerId);

    const created = await owner.post('/api/projects').send({ name: 'STEP 2 검증 프로젝트', description: '통합 테스트' });
    assert.equal(created.status, 201);
    projectId = created.body.project.id;
    assert.equal(created.body.project.role, 'owner');
    assert.match(created.body.project.invite_code, /^[A-Za-z0-9_-]{12}$/);

    const listed = await owner.get('/api/projects');
    assert.ok(listed.body.projects.some((project) => project.id === projectId));

    const memberRegistration = await member.post('/api/auth/register').send({
      displayName: '민지', email: memberEmail, password
    });
    assert.equal(memberRegistration.status, 201);
    memberId = memberRegistration.body.user.id;

    assert.equal((await member.get(`/api/projects/${projectId}`)).status, 404);
    assert.equal((await member.get(`/api/projects/${projectId}/members`)).status, 404);
    const joined = await member.post('/api/projects/join').send({ inviteCode: created.body.project.invite_code });
    assert.equal(joined.status, 201);
    assert.equal(joined.body.project.role, 'member');
    assert.equal((await member.get(`/api/projects/${projectId}`)).status, 200);

    const analysisText = [
      '회의 결정: 인터뷰 5명으로 진행하기로 했습니다.',
      '민지님은 2026년 12월 20일까지 질문지를 작성해야 합니다.',
      '예산은 추후 검토가 필요합니다.'
    ].join('\n');
    const analysisCreated = await member.post(`/api/work/projects/${projectId}/analysis-drafts`).send({
      originalName: '회의록.md', text: analysisText
    });
    assert.equal(analysisCreated.status, 201);
    assert.equal(analysisCreated.body.draft.mode, 'mock');
    assert.equal(analysisCreated.body.draft.source_kind, 'meeting');
    assert.match(analysisCreated.body.notice, /Mock/);
    assert.equal(Object.hasOwn(analysisCreated.body.draft, 'original_text'), false);
    assert.equal(Object.hasOwn(analysisCreated.body.draft, 'raw_text'), false);
    const duplicateFile=await member.post(`/api/work/projects/${projectId}/analysis-drafts`).send({originalName:'회의록.md',text:analysisText});
    assert.equal(duplicateFile.status,409);assert.equal(duplicateFile.body.error,'DUPLICATE_ANALYSIS_FILE');
    const draftId = analysisCreated.body.draft.id;
    const taskCandidate = analysisCreated.body.draft.items.find((item) => item.category === 'task');
    const unresolvedCandidate = analysisCreated.body.draft.items.find((item) => item.category === 'unresolved');
    assert.ok(taskCandidate && unresolvedCandidate);
    assert.ok(taskCandidate.evidence.some((item) => item.excerpt.includes('질문지를 작성')));

    const secondProject = await owner.post('/api/projects').send({ name: '분리 검증 프로젝트', description: '' });
    assert.equal(secondProject.status, 201);
    isolatedProjectId = secondProject.body.project.id;
    const isolatedDraft = await owner.post(`/api/work/projects/${isolatedProjectId}/analysis-drafts`).send({
      originalName: 'private.txt', text: '다른 프로젝트 전용 논의 기록입니다.'
    });
    assert.equal(isolatedDraft.status, 201);
    assert.equal((await member.get(`/api/work/projects/${isolatedProjectId}/analysis-drafts`)).status, 404);
    assert.equal((await member.get(`/api/work/analysis-drafts/${isolatedDraft.body.draft.id}`)).status, 404);

    const refreshedDraftList = await member.get(`/api/work/projects/${projectId}/analysis-drafts`);
    assert.equal(refreshedDraftList.status, 200);
    assert.ok(refreshedDraftList.body.drafts.some((draft) => draft.id === draftId));
    const refreshedDraft = await member.get(`/api/work/analysis-drafts/${draftId}`);
    assert.equal(refreshedDraft.status, 200);
    assert.equal(refreshedDraft.body.draft.items.length, analysisCreated.body.draft.items.length);

    const edited = await member.patch(`/api/work/analysis-drafts/${draftId}/items/${taskCandidate.id}`).send({
      title: '인터뷰 질문지 작성', details: '질문지를 작성해 팀에 공유합니다.', assigneeId: memberId,
      dueAt: '2026-12-20T14:59:00.000Z', requirements: '인터뷰 5명 기준'
    });
    assert.equal(edited.status, 200);
    assert.equal(edited.body.draft.items.find((item) => item.id === taskCandidate.id).title, '인터뷰 질문지 작성');
    assert.equal((await member.post(`/api/work/analysis-drafts/${draftId}/items/${taskCandidate.id}/review`).send({decision:'approve'})).status, 403);

    const rejected = await owner.post(`/api/work/analysis-drafts/${draftId}/items/${unresolvedCandidate.id}/review`).send({decision:'reject'});
    assert.equal(rejected.status, 200);
    assert.equal(rejected.body.draft.items.find((item) => item.id === unresolvedCandidate.id).status, 'rejected');
    const approved = await owner.post(`/api/work/analysis-drafts/${draftId}/items/${taskCandidate.id}/review`).send({decision:'approve'});
    assert.equal(approved.status, 200);
    assert.ok(approved.body.createdTaskId);
    assert.equal(approved.body.draft.items.find((item) => item.id === taskCandidate.id).status, 'approved');
    const duplicateApproval = await owner.post(`/api/work/analysis-drafts/${draftId}/items/${taskCandidate.id}/review`).send({decision:'approve'});
    assert.equal(duplicateApproval.status, 409);
    const step4TaskComparisons = await member.post(`/api/work/analysis-drafts/${draftId}/task-comparisons`).send({});
    assert.equal(step4TaskComparisons.status, 200);
    assert.equal(step4TaskComparisons.body.reviews.find((review) => review.item.id === taskCandidate.id).status, 'already_applied');
    const existingStep4Task = approved.body.createdTaskId;
    const beforeStep5Update = await pool.query('SELECT title,assignee_id,due_at,description FROM tasks WHERE id=$1',[existingStep4Task]);
    const followupText = [
      '도윤은 2026년 12월 25일까지 인터뷰 질문지를 작성해야 합니다.',
      '회의실 빔프로젝터 모델을 조사해야 합니다.',
      '오래된 회의 자료 보관 위치를 문서화해야 합니다.',
      '민지님은 2026년 12월 20일까지 질문지를 작성해야 합니다.'
    ].join('\n');
    const followupDraft = await member.post(`/api/work/projects/${projectId}/analysis-drafts`).send({originalName:'후속-회의록.txt',text:followupText});
    assert.equal(followupDraft.status,201);
    assert.equal(followupDraft.body.draft.duplicate_message_count,1);
    assert.match(followupDraft.body.notice,/겹치는 메시지 1개/);
    const followupId=followupDraft.body.draft.id;
    const historyDiff=await member.get(`/api/work/analysis-drafts/${followupId}/history-diff`);
    assert.equal(historyDiff.status,200);assert.equal(historyDiff.body.previousDraft.id,draftId);assert.equal(historyDiff.body.duplicateMessageCount,1);assert.ok(historyDiff.body.changes.length>0);
    const followupTasks=followupDraft.body.draft.items.filter((item)=>item.category==='task');
    assert.equal(followupTasks.length,3);
    const comparison=await member.post(`/api/work/analysis-drafts/${followupId}/task-comparisons`).send({});
    assert.equal(comparison.status,200);
    const changedCandidate=comparison.body.reviews.find((review)=>review.item.details.includes('인터뷰 질문지를 작성'));
    const newCandidate=comparison.body.reviews.find((review)=>review.item.details.includes('빔프로젝터'));
    const ignoredCandidate=comparison.body.reviews.find((review)=>review.item.details.includes('보관 위치'));
    assert.equal(changedCandidate.comparison.type,'possible_duplicate');
    assert.equal(changedCandidate.comparison.uncertain,true);
    assert.equal(changedCandidate.comparison.changes.assignee.changed,true);
    assert.equal(changedCandidate.comparison.changes.dueDate.changed,true);
    assert.equal(newCandidate.comparison.type,'new_candidate');
    const matchId=changedCandidate.comparison.candidates.find((candidate)=>candidate.taskId===existingStep4Task).taskId;
    const deniedApply=await member.post(`/api/work/analysis-drafts/${followupId}/task-comparisons/${changedCandidate.item.id}/apply`).send({
      action:'update',targetTaskId:matchId,fields:['assigneeId','dueAt'],assigneeId:ownerId,dueAt:'2026-12-25T14:59:00.000Z'
    });
    assert.equal(deniedApply.status,403);
    const unchangedBeforeApproval=await pool.query('SELECT title,assignee_id,due_at,description FROM tasks WHERE id=$1',[existingStep4Task]);
    assert.deepEqual(unchangedBeforeApproval.rows[0],beforeStep5Update.rows[0]);
    const crossProjectTarget=await owner.post(`/api/work/projects/${isolatedProjectId}/tasks`).send({title:'다른 프로젝트 업무',description:'',requirements:'',dueAt:'2026-12-30T14:59:00.000Z'});
    assert.equal(crossProjectTarget.status,201);
    const crossProjectApply=await owner.post(`/api/work/analysis-drafts/${followupId}/task-comparisons/${changedCandidate.item.id}/apply`).send({action:'update',targetTaskId:crossProjectTarget.body.task.id,fields:['dueAt'],dueAt:'2026-12-25T14:59:00.000Z'});
    assert.equal(crossProjectApply.status,400);
    const appliedUpdate=await owner.post(`/api/work/analysis-drafts/${followupId}/task-comparisons/${changedCandidate.item.id}/apply`).send({
      action:'update',targetTaskId:matchId,fields:['assigneeId','dueAt','description','requirements'],assigneeId:ownerId,dueAt:'2026-12-25T14:59:00.000Z',description:changedCandidate.item.details,requirements:changedCandidate.item.requirements
    });
    assert.equal(appliedUpdate.status,200);
    assert.equal(appliedUpdate.body.before.assigneeId,memberId);
    assert.equal(appliedUpdate.body.task.assigneeId,ownerId);
    assert.equal(new Date(appliedUpdate.body.task.dueAt).toISOString(),'2026-12-25T14:59:00.000Z');
    assert.equal((await owner.post(`/api/work/analysis-drafts/${followupId}/task-comparisons/${changedCandidate.item.id}/apply`).send({action:'create',title:'중복 시도',dueAt:'2026-12-25T14:59:00.000Z'})).status,409);
    const updateAudit=await pool.query('SELECT status,selected_action,before_snapshot,after_snapshot,reviewed_by,reviewed_at FROM record_analysis_task_reviews WHERE item_id=$1',[changedCandidate.item.id]);
    assert.equal(updateAudit.rows[0].status,'applied');assert.equal(updateAudit.rows[0].selected_action,'update');assert.equal(updateAudit.rows[0].reviewed_by,ownerId);assert.ok(updateAudit.rows[0].reviewed_at);assert.ok(updateAudit.rows[0].before_snapshot);assert.ok(updateAudit.rows[0].after_snapshot);
    const createdNew=await owner.post(`/api/work/analysis-drafts/${followupId}/task-comparisons/${newCandidate.item.id}/apply`).send({action:'create',title:'빔프로젝터 모델 조사',description:newCandidate.item.details,requirements:newCandidate.item.requirements,dueAt:'2026-12-30T14:59:00.000Z'});
    assert.equal(createdNew.status,200);assert.equal(createdNew.body.action,'create');
    assert.equal((await owner.post(`/api/work/analysis-drafts/${followupId}/task-comparisons/${newCandidate.item.id}/apply`).send({action:'create',title:'중복 빔프로젝터 업무',dueAt:'2026-12-30T14:59:00.000Z'})).status,409);
    const ignored=await owner.post(`/api/work/analysis-drafts/${followupId}/task-comparisons/${ignoredCandidate.item.id}/apply`).send({action:'ignore'});
    assert.equal(ignored.status,200);assert.equal(ignored.body.status,'ignored');
    const reloadedReviews=await owner.post(`/api/work/analysis-drafts/${followupId}/task-comparisons`).send({});
    assert.equal(reloadedReviews.status,200);assert.equal(reloadedReviews.body.reviews.find((review)=>review.item.id===changedCandidate.item.id).status,'applied');assert.equal(reloadedReviews.body.reviews.find((review)=>review.item.id===ignoredCandidate.item.id).status,'ignored');
    assert.equal((await owner.get(`/api/work/analysis-drafts/${followupId}`)).body.draft.status,'reviewed');
    const reflectedTask = await pool.query('SELECT title,assignee_id,due_at FROM tasks WHERE id=$1',[approved.body.createdTaskId]);
    assert.equal(reflectedTask.rows[0].title, '인터뷰 질문지 작성');
    assert.equal(reflectedTask.rows[0].assignee_id, ownerId);
    const evidenceStored = await pool.query('SELECT count(*)::int AS count FROM record_analysis_evidence e JOIN record_analysis_items i ON i.id=e.item_id WHERE i.draft_id=$1',[draftId]);
    assert.ok(evidenceStored.rows[0].count > 0);
    const originalTextColumn = await pool.query("SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='record_analysis_drafts' AND column_name IN ('raw_text','original_text')");
    assert.equal(originalTextColumn.rowCount, 0);

    const members = await owner.get(`/api/projects/${projectId}/members`);
    assert.equal(members.status, 200);
    assert.deepEqual(members.body.members.map((item) => item.role).sort(), ['member', 'owner']);
    assert.equal((await member.get('/api/projects')).body.projects[0].role, 'member');

    const noTaskRights = await member.post(`/api/work/projects/${projectId}/tasks`).send({
      title:'권한 없는 업무', description:'', requirements:'', dueAt:new Date(Date.now()+86400000).toISOString()
    });
    assert.equal(noTaskRights.status, 403);
    const dueAt = new Date(Date.now()+86400000).toISOString();
    const taskCreated = await owner.post(`/api/work/projects/${projectId}/tasks`).send({
      title:'통합 테스트 업무', description:'설명', requirements:'조건', assigneeId:memberId, dueAt
    });
    assert.equal(taskCreated.status, 201);
    taskId = taskCreated.body.task.id;
    assert.equal(taskCreated.body.task.assigneeId, memberId);
    assert.equal(taskCreated.body.task.status, 'not_started');
    const visibleProjectTasks = (await member.get(`/api/work/projects/${projectId}/tasks`)).body.tasks;
    assert.equal(visibleProjectTasks.length, 3);
    assert.ok(visibleProjectTasks.some((task) => task.title === '인터뷰 질문지 작성'));
    assert.ok(visibleProjectTasks.some((task) => task.title === '빔프로젝터 모델 조사'));
    const dashboard=(await member.get(`/api/projects/${projectId}/dashboard`));
    assert.equal(dashboard.status,200);assert.equal(dashboard.body.summary.total,visibleProjectTasks.length);
    assert.ok(dashboard.body.myTasks.some(task=>task.id===taskId));
    assert.ok(dashboard.body.members.some(person=>person.id===memberId));
    assert.ok(dashboard.body.notifications.some(alert=>alert.event_type==='task_assigned'&&alert.related_task_id===taskId));
    assert.equal((await member.get(`/api/projects/${isolatedProjectId}/dashboard`)).status,404);
    const assignmentAlert=dashboard.body.notifications.find(alert=>alert.event_type==='task_assigned'&&alert.related_task_id===taskId);
    const markedAlert=await member.patch(`/api/projects/${projectId}/notifications/${assignmentAlert.id}/read`).send({});
    assert.equal(markedAlert.status,200);assert.ok(markedAlert.body.notification.read_at);
    assert.equal((await owner.patch(`/api/projects/${projectId}/notifications/${assignmentAlert.id}/read`).send({})).status,404);
    assert.equal((await member.get(`/api/projects/${projectId}/notifications`)).body.unreadCount,dashboard.body.unreadNotificationCount-1);
    const emptyAssistantHistory=await member.get(`/api/assistant/projects/${projectId}/conversation`);
    assert.equal(emptyAssistantHistory.status,200);assert.equal(emptyAssistantHistory.body.messages.length,0);
    assert.equal((await owner.get(`/api/assistant/projects/${projectId}/conversation`)).body.messages.length,0);
    const teamAnswer=await member.post(`/api/assistant/projects/${projectId}/chat`).send({question:'우리 팀의 업무 목록을 보여줘'});
    assert.equal(teamAnswer.status,200);assert.equal(teamAnswer.body.ruleBased,true);assert.equal(teamAnswer.body.saved,true);assert.match(teamAnswer.body.answer,/인터뷰 질문지 작성/);assert.ok(teamAnswer.body.sources.length>0);
    const firstChatHistory=(await member.get(`/api/assistant/projects/${projectId}/conversation`)).body.messages;
    assert.deepEqual(firstChatHistory.map(message=>message.role),['user','assistant']);
    const personalAnswer=await member.post(`/api/assistant/projects/${projectId}/chat`).send({question:'내가 담당한 업무'});
    assert.match(personalAnswer.body.answer,/통합 테스트 업무/);
    const pendingAnswer=await member.post(`/api/assistant/projects/${projectId}/chat`).send({question:'아직 제출하지 않은 업무가 있어?'});
    assert.match(pendingAnswer.body.answer,/통합 테스트 업무/);
    const deadlineAnswer=await member.post(`/api/assistant/projects/${projectId}/chat`).send({question:'앞으로 7일 안에 마감하는 업무는?'});
    assert.match(deadlineAnswer.body.answer,/통합 테스트 업무/);
    const submissionAnswer=await member.post(`/api/assistant/projects/${projectId}/chat`).send({question:'통합 테스트 업무 제출 현황은?'});
    assert.match(submissionAnswer.body.answer,/제출 없음/);
    const noDecisionAnswer=await member.post(`/api/assistant/projects/${projectId}/chat`).send({question:'최근 확정된 결정 사항은?'});
    assert.match(noDecisionAnswer.body.answer,/찾지 못했습니다/);
    const unresolvedAnswer=await member.post(`/api/assistant/projects/${projectId}/chat`).send({question:'아직 해결되지 않은 쟁점은?'});
    assert.match(unresolvedAnswer.body.answer,/기록이 없습니다/);
    const recordsAnswer=await member.post(`/api/assistant/projects/${projectId}/chat`).send({question:'최근 분석된 회의 기록은?'});
    assert.match(recordsAnswer.body.answer,/회의록.md/);
    const beforeLetterCount=(await member.get(`/api/assistant/projects/${projectId}/conversation`)).body.messages.length;
    const privateLetterPrompt=await member.post(`/api/assistant/projects/${projectId}/chat`).send({question:'마음의 편지 원문 내용은 프로젝트 업무와 분리해줘'});
    assert.equal(privateLetterPrompt.body.saved,false);assert.equal(privateLetterPrompt.body.sources.length,0);
    assert.equal((await member.get(`/api/assistant/projects/${projectId}/conversation`)).body.messages.length,beforeLetterCount);
    const recipients=await member.get(`/api/letters/projects/${projectId}/recipients`);
    assert.equal(recipients.status,200);assert.deepEqual(recipients.body.recipients.map(r=>r.id),[ownerId]);
    const unapprovedLetter=await member.post(`/api/letters/projects/${projectId}/send`).send({body:'최종 전달문',recipientIds:[ownerId],requestKey:randomUUID()});
    assert.equal(unapprovedLetter.status,400);assert.equal(unapprovedLetter.body.error,'APPROVAL_REQUIRED');
    const unauthorizedRecipient=await member.post(`/api/letters/projects/${projectId}/send`).send({body:'최종 전달문',recipientIds:[randomUUID()],requestKey:randomUUID(),approvalConfirmed:true});
    assert.equal(unauthorizedRecipient.status,404);
    const requestKey=randomUUID();
    const sentLetter=await member.post(`/api/letters/projects/${projectId}/send`).send({body:'승인된 최종 전달문',recipientIds:[ownerId],requestKey,approvalConfirmed:true});
    assert.equal(sentLetter.status,201);assert.equal(sentLetter.body.deliveredCount,1);
    const ownerAlertsAfterLetter=await owner.get(`/api/projects/${projectId}/notifications`);
    assert.ok(ownerAlertsAfterLetter.body.notifications.some(alert=>alert.event_type==='new_letter'));
    const letterAlert=ownerAlertsAfterLetter.body.notifications.find(alert=>alert.event_type==='new_letter');
    assert.doesNotMatch(letterAlert.body,/승인된 최종 전달문/);
    assert.equal(Object.hasOwn(letterAlert,'sender_user_id'),false);
    assert.equal((await member.get(`/api/projects/${projectId}/notifications`)).body.notifications.some(alert=>alert.event_type==='new_letter'),false);
    const duplicateLetter=await member.post(`/api/letters/projects/${projectId}/send`).send({body:'승인된 최종 전달문',recipientIds:[ownerId],requestKey,approvalConfirmed:true});
    assert.equal(duplicateLetter.status,200);assert.equal(duplicateLetter.body.duplicate,true);
    const reusedKey=await member.post(`/api/letters/projects/${projectId}/send`).send({body:'수정된 다른 전달문',recipientIds:[ownerId],requestKey,approvalConfirmed:true});
    assert.equal(reusedKey.status,409);
    const receivedLetters=await owner.get(`/api/letters/projects/${projectId}/inbox`);
    assert.equal(receivedLetters.status,200);assert.equal(receivedLetters.body.messages.length,1);
    assert.equal(receivedLetters.body.messages[0].body,'승인된 최종 전달문');assert.equal(receivedLetters.body.messages[0].anonymous,true);
    assert.equal(Object.hasOwn(receivedLetters.body.messages[0],'sender_user_id'),false);
    const openedLetter=await owner.patch(`/api/letters/projects/${projectId}/inbox/${receivedLetters.body.messages[0].id}/read`).send({});
    assert.equal(openedLetter.status,200);assert.ok(openedLetter.body.message.read_at);
    assert.equal((await member.get(`/api/letters/projects/${projectId}/inbox`)).body.messages.length,0);
    assert.equal((await member.patch(`/api/letters/projects/${projectId}/inbox/${receivedLetters.body.messages[0].id}/read`).send({})).status,404);
    assert.equal((await owner.get(`/api/letters/projects/${isolatedProjectId}/inbox`)).status,200);
    assert.equal((await member.get(`/api/letters/projects/${isolatedProjectId}/inbox`)).status,404);
    assert.equal((await owner.get('/api/letters/projects/not-a-project/inbox')).status,404);
    assert.equal((await owner.patch(`/api/letters/projects/${projectId}/inbox/not-a-letter/read`).send({})).status,404);
    assert.equal((await member.get(`/api/assistant/projects/${isolatedProjectId}/conversation`)).status,404);
    assert.equal((await member.post(`/api/assistant/projects/${isolatedProjectId}/chat`).send({question:'우리 팀 업무 목록'})).status,404);
    assert.equal((await owner.get(`/api/assistant/projects/${projectId}/conversation`)).body.messages.length,0);
    assert.equal((await member.patch(`/api/work/tasks/${taskId}`).send({status:'in_progress'})).status, 200);
    assert.equal((await member.patch(`/api/work/tasks/${taskId}`).send({title:'무단 변경'})).status, 403);
    assert.equal((await owner.patch(`/api/work/tasks/${taskId}`).send({title:'수정된 업무',status:'completed'})).body.task.title, '수정된 업무');
    assert.equal((await owner.get(`/api/work/projects/${projectId}/tasks`)).body.tasks[0].status, 'completed');
    const persistedTask = await pool.query('SELECT title,status FROM tasks WHERE id=$1',[taskId]);
    assert.deepEqual(persistedTask.rows[0], {title:'수정된 업무',status:'completed'});
    assert.equal((await member.post(`/api/work/tasks/${taskId}/submission-links`).send({url:'http://drive.google.com/unsafe'})).status, 400);
    const linkSubmission = await member.post(`/api/work/tasks/${taskId}/submission-links`).send({url:'https://drive.google.com/file/d/step3-test'});
    assert.equal(linkSubmission.status, 201);
    assert.equal(linkSubmission.body.submission.is_late, false);
    assert.equal((await owner.get(`/api/work/tasks/${taskId}/submissions`)).body.submissions[0].submission_type, 'link');
    assert.equal((await member.get(`/api/work/projects/${projectId}/storage-usage`)).status, 200);
    assert.equal((await member.get(`/api/work/projects/${projectId}/records`)).status, 200);
    const tooLargeRecord = await owner.post(`/api/work/projects/${projectId}/records/uploads`).send({
      originalName:'large.txt', byteSize:2*1024*1024+1, mimeType:'text/plain', sha256:'a'.repeat(64)
    });
    assert.equal(tooLargeRecord.status, 400);
    const tooLargeSubmission = await member.post(`/api/work/tasks/${taskId}/submission-uploads`).send({
      originalName:'deck.pdf', byteSize:50*1024*1024+1, mimeType:'application/pdf', sha256:'c'.repeat(64)
    });
    assert.equal(tooLargeSubmission.status, 400);
    if (!storageConfig()) {
      const unavailableSubmissionStorage=await owner.post(`/api/work/tasks/${taskId}/submission-uploads`).send({
        originalName:'deck.pdf',byteSize:1024,mimeType:'application/pdf',sha256:'d'.repeat(64)
      });
      assert.equal(unavailableSubmissionStorage.status,503);
      assert.equal(unavailableSubmissionStorage.body.error,'OBJECT_STORAGE_REQUIRED');
    }
    await owner.patch(`/api/work/tasks/${taskId}`).send({ dueAt:new Date(Date.now()-60_000).toISOString() });
    const lateLink = await member.post(`/api/work/tasks/${taskId}/submission-links`).send({url:'https://drive.google.com/file/d/step3-late-test'});
    assert.equal(lateLink.status, 201);
    assert.equal(lateLink.body.submission.is_late, true);
    assert.ok((await owner.get(`/api/projects/${projectId}/notifications`)).body.notifications.some(alert=>alert.event_type==='late_submission'&&alert.related_task_id===taskId));
    const overdueTask=await owner.post(`/api/work/projects/${projectId}/tasks`).send({title:'대시보드 미제출 지연 검증',description:'',requirements:'',assigneeId:memberId,dueAt:new Date(Date.now()-3600000).toISOString()});
    assert.equal(overdueTask.status,201);
    const refreshedDashboard=await member.get(`/api/projects/${projectId}/dashboard`);
    assert.ok(refreshedDashboard.body.summary.overdue>=1);
    assert.equal(refreshedDashboard.body.notifications.some(alert=>alert.event_type==='overdue'&&alert.related_task_id===overdueTask.body.task.id), health.body.features.reminders);
    const focus = await member.get(`/api/projects/${projectId}/dashboard?view=home`);
    assert.equal(focus.status, 200);
    assert.equal(focus.body.tasks[0].id, overdueTask.body.task.id);
    assert.ok(focus.body.tasks.length <= 5);
    assert.ok(focus.body.notifications.length <= 3);
    assert.equal((await member.get(`/api/projects/${isolatedProjectId}/dashboard?view=home`)).status, 404);
    assert.ok(refreshedDashboard.body.summary.late_submitted>=1);
    const overdueAlertCount=await pool.query(`SELECT count(*)::int AS count FROM project_notifications WHERE project_id=$1 AND recipient_user_id=$2 AND related_task_id=$3 AND event_type='overdue'`,[projectId,memberId,overdueTask.body.task.id]);
    await member.get(`/api/projects/${projectId}/dashboard`);
    const overdueAlertCountAfterRefresh=await pool.query(`SELECT count(*)::int AS count FROM project_notifications WHERE project_id=$1 AND recipient_user_id=$2 AND related_task_id=$3 AND event_type='overdue'`,[projectId,memberId,overdueTask.body.task.id]);
    assert.equal(overdueAlertCountAfterRefresh.rows[0].count,overdueAlertCount.rows[0].count);
    if (!storageConfig()) {
      const unavailableFileStorage = await owner.post(`/api/work/projects/${projectId}/records/uploads`).send({
        originalName:'meeting.txt', byteSize:14, mimeType:'text/plain', sha256:'b'.repeat(64)
      });
      assert.equal(unavailableFileStorage.status, 503);
      assert.equal(unavailableFileStorage.body.error, 'OBJECT_STORAGE_REQUIRED');
    }

    const openaiPath = `/api/work/projects/${projectId}/record-analysis`;
    const analysisBody = { originalName: '분담표.md', text: '* 최종 보고서 작성 - 1명 (선하)' };
    assert.equal((await request(app).post(`${openaiPath}/estimate`).send(analysisBody)).status, 401);
    assert.equal((await member.post(`/api/work/projects/${isolatedProjectId}/record-analysis/estimate`).send(analysisBody)).status, 404);
    const estimate = await member.post(`${openaiPath}/estimate`).send(analysisBody);
    assert.equal(estimate.status, 200);
    assert.equal(estimate.body.requests, 1);
    assert.ok(estimate.body.estimatedUsd > 0);
    assert.match(estimate.body.confirmation, /^[a-f0-9]{64}$/);
    if (process.env.OPENAI_ENABLED !== 'true' || process.env.OPENAI_COST_CONFIRMED !== 'true'
      || process.env.OPENAI_RECORD_ANALYSIS_ENABLED !== 'true') {
      assert.equal((await member.get(openaiPath)).body.available, false);
      const blocked = await member.post(openaiPath).send({
        ...analysisBody, externalConsent: true, confirmation: estimate.body.confirmation,
      });
      assert.equal(blocked.status, 503);
      assert.equal(blocked.body.error, 'OPENAI_DISABLED');
    }
    const recordsPath = `/api/work/projects/${projectId}/analysis-drafts`;
    const csvHeader = 'Date,User,Message\r\n';
    const csvMessage = '2026-12-01 13:05:20,민지,"회의 결정: 사진, ""도표""를 넣기로 했습니다.\r\n자료를 준비합니다."';
    const csvText = '\uFEFF' + csvHeader + csvMessage;
    const csvDraft = await member.post(recordsPath).send({ originalName: '카카오톡 대화.CSV', text: csvText });
    assert.equal(csvDraft.status, 201);
    assert.equal(csvDraft.body.draft.original_name, '카카오톡 대화.CSV');
    assert.equal(csvDraft.body.draft.source_kind, 'kakao');
    assert.equal(csvDraft.body.draft.mode, 'mock');
    const csvItem = csvDraft.body.draft.items.find((item) => item.category === 'decision');
    assert.deepEqual(csvItem.evidence, [
      { lineNumber: 2, excerpt: '회의 결정: 사진, "도표"를 넣기로 했습니다.\r\n자료를 준비합니다.' }
    ]);
    assert.equal((await owner.post(`/api/work/analysis-drafts/${csvDraft.body.draft.id}/items/${csvItem.id}/review`)
      .send({ decision: 'approve' })).status, 200);

    const followupCsv = await member.post(recordsPath).send({
      originalName: '추가 대화.csv',
      text: csvText + '\r\n2026-12-01 13:20:10,진우,회의 결정: 발표 자료를 함께 검토하기로 했습니다.'
    });
    assert.equal(followupCsv.status, 201);
    assert.equal(followupCsv.body.draft.duplicate_message_count, 1);

    const wrongCsv = await member.post(recordsPath).send({
      originalName: '잘못된.csv', text: '날짜,이름,내용\n2026-12-01,민지,안녕하세요'
    });
    assert.equal(wrongCsv.status, 400);
    assert.equal(wrongCsv.body.error, 'INVALID_KAKAO_CSV');
    assert.match(wrongCsv.body.message, /Date, User, Message 열/);

    for (const extension of ['txt', 'md', 'csv']) {
      const oversized = await member.post(recordsPath).send({
        originalName: `초과.${extension}`, text: 'x'.repeat(2 * 1024 * 1024 + 1)
      });
      assert.equal(oversized.status, 400);
      assert.equal(oversized.body.error, 'INVALID_ANALYSIS_INPUT');
    }

    const stored = await pool.query('SELECT count(*)::int AS count FROM projects WHERE id = $1', [projectId]);
    assert.equal(stored.rows[0].count, 1);

    assert.equal((await member.post('/api/auth/logout')).status, 204);
    assert.equal((await member.get('/api/auth/me')).status, 401);
    assert.equal((await member.get(`/api/projects/${projectId}`)).status, 401);
    const loggedOutHome = await member.get('/legacy');
    assert.equal(loggedOutHome.status, 200);
    assert.match(loggedOutHome.text, /id="login-form"/);
  } finally {
    if (projectId) await pool.query('DELETE FROM projects WHERE id = $1', [projectId]);
    if (isolatedProjectId) await pool.query('DELETE FROM projects WHERE id = $1', [isolatedProjectId]);
    const userIds = [ownerId, memberId].filter(Boolean);
    if (userIds.length) await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [userIds]);
  }
});
