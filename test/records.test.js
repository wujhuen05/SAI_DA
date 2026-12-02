const assert = require('node:assert/strict');
const test = require('node:test');
const { createHash } = require('node:crypto');
const workRoutes = require('../src/routes/work');
const { mockAnalyze, parseKoreanDue } = require('../src/analysis/mock');
const { compareTaskCandidate } = require('../src/analysis/compare');

test('KakaoTalk TXT extracts speaker, Seoul time, message and source line', () => {
  const messages = workRoutes.parseRecordMessages('2026년 11월 27일 금요일\n[오후 3:45] 민지 : 자료를 공유할게요.', '.txt');
  assert.equal(messages.length, 1);
  assert.equal(messages[0].speaker, '민지');
  assert.equal(messages[0].occurredAt, '2026-11-27T06:45:00.000Z');
  assert.equal(messages[0].content, '자료를 공유할게요.');
  assert.equal(messages[0].lineNumber, 2);
});

test('identical files and normalized messages produce stable duplicate fingerprints', () => {
  const first = Buffer.from('회의 결정: 사용자 인터뷰 5명');
  const same = Buffer.from('회의 결정: 사용자 인터뷰 5명');
  assert.equal(createHash('sha256').update(first).digest('hex'), createHash('sha256').update(same).digest('hex'));
  assert.equal(workRoutes.messageFingerprint({speaker:'민지',occurredAt:null,content:'결정   사항'}),
    workRoutes.messageFingerprint({speaker:'민지',occurredAt:null,content:'결정 사항'}));
});

test('Korean meeting notes produce labeled mock decisions, task candidates and evidence', () => {
  const messages = [
    { lineNumber: 2, content: '회의 결정: 인터뷰 5명으로 진행하기로 했습니다.' },
    { lineNumber: 3, content: '민지님은 2026년 12월 20일까지 질문지를 작성해야 합니다.' },
    { lineNumber: 4, content: '예산은 추후 검토가 필요합니다.' }
  ];
  const items = mockAnalyze(messages, new Date('2026-11-29T00:00:00.000Z'));
  assert.ok(items.some((item) => item.category === 'decision'));
  const task = items.find((item) => item.category === 'task');
  assert.ok(task);
  assert.equal(task.dueAt, '2026-12-20T14:59:00.000Z');
  assert.equal(task.evidence[0].lineNumber, 3);
  assert.match(task.uncertainty, /Mock/);
  assert.ok(items.some((item) => item.category === 'unresolved'));
});

test('KakaoTalk mock analysis retains speaker as a tentative assignee', () => {
  const items = mockAnalyze([{ lineNumber: 8, speaker: '도윤', content: '제가 다음 회의 자료를 준비할게요.' }]);
  const task = items.find((item) => item.category === 'task');
  assert.equal(task.assigneeName, '도윤');
  assert.equal(task.dueAt, null);
  assert.equal(parseKoreanDue('내일 오후 3시', new Date('2026-11-29T00:00:00.000Z')), '2026-11-30T06:00:00.000Z');
});

test('task comparison detects a possible duplicate plus assignee and deadline changes', () => {
  const item = {
    title: '새 업무 후보', details: '도윤은 인터뷰 질문지를 작성해야 합니다.',
    requirements: '인터뷰 질문지를 작성해야 합니다.', assignee_name: '도윤',
    assignee_id: 'member-new', assignee_display_name: '도윤', due_at: '2026-12-20T14:59:00.000Z',
    confidence: 'medium', uncertainty: '마감과 근거를 확인해 주세요.'
  };
  const result = compareTaskCandidate(item, [{
    id: 'task-existing', title: '인터뷰 질문지 작성', description: '인터뷰 질문지를 작성합니다.',
    requirements: '인터뷰 5명 기준', assignee_id: 'member-old', assignee_name: '민지',
    due_at: '2026-12-15T14:59:00.000Z', updated_at: new Date('2026-11-30T00:00:00.000Z')
  }], [{ excerpt: item.details }]);
  assert.equal(result.type, 'possible_duplicate');
  assert.equal(result.uncertain, true);
  assert.equal(result.changes.assignee.changed, true);
  assert.equal(result.changes.dueDate.changed, true);
  assert.match(result.mockNotice, /자동으로 업무를 생성하거나 수정하지 않습니다/);
});

test('task comparison treats unrelated candidates as new without a confident match', () => {
  const result = compareTaskCandidate({ title:'새 업무 후보',details:'빔프로젝터 모델을 조사해야 합니다.',requirements:'',confidence:'low',uncertainty:'확인 필요' }, [
    { id:'task-1',title:'인터뷰 질문지 작성',description:'인터뷰 질문지를 만듭니다.',requirements:'',assignee_name:null,assignee_id:null,due_at:null,updated_at:new Date() }
  ]);
  assert.equal(result.type, 'new_candidate');
  assert.equal(result.uncertain, true);
});

test('KakaoTalk CSV handles BOM, CRLF, commas, escaped quotes and multiline messages', () => {
  const text = [
    '\uFEFFDate,User,Message',
    '2026-12-01 13:05:20,민지,"첫 줄, ""인용""',
    '둘째 줄"',
    '',
    '2026. 12. 1. 오후 1:06,진우,다음 메시지'
  ].join('\r\n');
  assert.deepEqual(workRoutes.parseRecordMessages(text, '.csv'), [
    { content: '첫 줄, "인용"\r\n둘째 줄', speaker: '민지', occurredAt: '2026-12-01T04:05:20.000Z', lineNumber: 2 },
    { content: '다음 메시지', speaker: '진우', occurredAt: '2026-12-01T04:06:00.000Z', lineNumber: 5 }
  ]);
});

test('KakaoTalk CSV and TXT use the same fingerprint for equivalent messages', () => {
  const [csv] = workRoutes.parseRecordMessages('Message,User,Date\n같은 메시지,민지,2026-12-01T13:05:00+09:00', '.csv');
  const [txt] = workRoutes.parseRecordMessages('2026년 12월 1일\n[오후 1:05] 민지 : 같은 메시지', '.txt');
  assert.equal(workRoutes.messageFingerprint(csv), workRoutes.messageFingerprint(txt));
});

test('KakaoTalk CSV rejects wrong headers, inconsistent columns, unclosed quotes and invalid dates', () => {
  for (const [text, error] of [
    ['Time,Name,Content\n2026-12-01,민지,메시지', /Date, User, Message 열/],
    ['Date,User,Message\n2026-12-01 13:05,민지,메시지,추가값', /2번째 줄.*열 개수/],
    ['Date,User,Message\n2026-12-01 13:05,민지,"닫히지 않은 메시지', /따옴표 형식/],
    ['Date,User,Message\n2026-02-30 13:05,민지,메시지', /2번째 줄.*날짜·시간/],
    ['Date,User,Message\n2026-12-01 13:05,,메시지', /2번째 줄.*발화자/]
  ]) {
    assert.throws(() => workRoutes.parseRecordMessages(text, '.csv'), error);
  }
});
