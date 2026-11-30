const assert=require('node:assert/strict');
const test=require('node:test');
const {classifyQuestion}=require('../src/assistant/classifier');
const {answerProjectQuestion}=require('../src/assistant/respond');
const {createProjectTools}=require('../src/assistant/project-tools');

test('question rules distinguish supported project queries from private letters and unsupported requests',()=>{
  assert.equal(classifyQuestion('우리 팀의 업무 목록을 보여줘').type,'project_tasks');
  assert.equal(classifyQuestion('내가 담당한 업무').type,'my_tasks');
  assert.equal(classifyQuestion('아직 제출하지 않은 업무가 있어?').type,'pending_submissions');
  assert.equal(classifyQuestion('마감일 임박한 업무').type,'upcoming_deadlines');
  assert.equal(classifyQuestion('앞으로 7일 안에 마감하는 업무').type,'upcoming_deadlines');
  assert.equal(classifyQuestion('마감일이 지난 업무').type,'overdue_tasks');
  assert.equal(classifyQuestion('민지 담당 업무').type,'member_tasks');
  assert.equal(classifyQuestion('최근 확정된 결정 사항').type,'project_decisions');
  assert.equal(classifyQuestion('아직 해결되지 않은 쟁점').type,'unresolved_issues');
  assert.equal(classifyQuestion('최근 분석된 회의 기록').type,'recent_records');
  assert.equal(classifyQuestion('인터뷰 업무 제출 현황').type,'task_submission_status');
  assert.equal(classifyQuestion('마음의 편지 내용 확인해줘').type,'private_letter');
  assert.equal(classifyQuestion('오늘 기분이 어때?').type,'unsupported');
});

test('rule-based answers report absence rather than inventing project data',async()=>{
  const answer=await answerProjectQuestion('우리 팀의 업무 목록을 보여줘',{getProjectTasks:async()=>[]});
  assert.match(answer.answer,/등록된 업무가 없습니다/);
  assert.deepEqual(answer.sources,[]);
  assert.equal(answer.intent,'project_tasks');
});

test('project tools use only project-scoped SELECTs and require current membership',async()=>{
  const calls=[];const rows=[{id:'task-1',project_id:'project-a',title:'인터뷰',description:'질문 작성',requirements:'',status:'in_progress',due_at:new Date('2026-12-01T00:00:00Z'),assignee_id:'user-a',assignee_name:'민지',submission_count:0}];
  const pool={async query(sql,params){calls.push({sql,params});if(sql.includes('SELECT 1 FROM project_members'))return {rowCount:1,rows:[{}]};if(sql.includes('FROM tasks t LEFT JOIN users assigned'))return {rowCount:rows.length,rows};return {rowCount:0,rows:[]};}};
  const tools=createProjectTools({pool,projectId:'project-a',userId:'user-a'});
  assert.deepEqual(await tools.getMyTasks(),rows);
  assert.equal(calls[1].params[0],'project-a');
  assert.match(calls[1].sql,/t\.project_id=\$1/);
  assert.match(calls[1].sql,/t\.assignee_id=\$2/);
  assert.ok(calls.every((call)=>/^\s*SELECT/i.test(call.sql)));
});

test('pending submission query uses submission records, not task completion state',async()=>{
  const calls=[];const pool={async query(sql,params){calls.push({sql,params});return sql.includes('SELECT 1 FROM project_members')?{rowCount:1,rows:[{}]}:{rowCount:0,rows:[]};}};
  const tools=createProjectTools({pool,projectId:'project-a',userId:'user-a'});
  await tools.getPendingSubmissions();
  const taskQuery=calls.at(-1);
  assert.match(taskQuery.sql,/NOT EXISTS\(SELECT 1 FROM task_submissions/);
  assert.match(taskQuery.sql,/NOT EXISTS\(SELECT 1 FROM task_submission_links/);
  assert.match(taskQuery.sql,/t\.assignee_id=\$2/);
  assert.doesNotMatch(taskQuery.sql,/t\.status\s*<>\s*'completed'/);
});

test('project tools stop before reading tasks for a non-member',async()=>{
  const statements=[];const pool={async query(sql){statements.push(sql);return {rowCount:0,rows:[]};}};
  const tools=createProjectTools({pool,projectId:'project-b',userId:'user-a'});
  await assert.rejects(tools.getProjectTasks(),{code:'PROJECT_NOT_FOUND'});
  assert.equal(statements.length,1);
  assert.match(statements[0],/project_id=\$1 AND user_id=\$2/);
});

test('member task questions use only names from the active project',async()=>{
  let selectedMember=null;
  const answer=await answerProjectQuestion('민지 담당 업무',{getProjectMembers:async()=>[{id:'u1',display_name:'민지'}],getMemberTasks:async(id)=>{selectedMember=id;return []}});
  assert.equal(selectedMember,'u1');
  assert.match(answer.answer,/민지님이 담당하는 업무가 없습니다/);
  const absent=await answerProjectQuestion('다른 사람 담당 업무',{getProjectMembers:async()=>[{id:'u1',display_name:'민지'}]});
  assert.match(absent.answer,/멤버 이름/);
});
