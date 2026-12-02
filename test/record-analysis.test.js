const assert = require('node:assert/strict');
const test = require('node:test');
const { createRecordAnalysis, prepareAnalysis, schema, matchAssignees } = require('../src/analysis/llm');
const { analysisInput } = require('../src/routes/work');

const enabled = {
  OPENAI_ENABLED: 'true',
  OPENAI_COST_CONFIRMED: 'true',
  OPENAI_RECORD_ANALYSIS_ENABLED: 'true',
  OPENAI_API_KEY: 'test-key',
};
const ref = (lineNumber, excerpt) => ({ lineNumber, excerpt });
function task(title, evidence, fields = {}) {
  return {
    category: 'task', title, details: '', assigneeNames: [], headcount: null, requirements: '',
    agreement: 'unclear', confidence: 'medium', uncertainty: '', dateExpression: null, datePrecision: null,
    dueAt: null, dateBasis: null, evidence, ...fields,
  };
}
function response(items, summary = '', summaryEvidence = []) {
  return { summary, summaryEvidence, items };
}
function harness(replies, env = enabled) {
  const calls = [];
  const service = createRecordAnalysis({
    env,
    createClient: (options) => {
      assert.equal(options.maxRetries, 0);
      assert.equal(options.logLevel, 'off');
      return { responses: { create: async (request) => {
        assert.equal(request.store, false);
        assert.equal(request.tools, undefined);
        assert.equal(request.text.format.strict, true);
        assert.equal(request.text.format.schema, schema);
        calls.push(JSON.parse(request.input));
        const next = replies.shift();
        return next?.status ? next : { status: 'completed', output_text: JSON.stringify(next) };
      } } };
    },
  });
  return { service, calls };
}
function confirm(plan) {
  return { externalConsent: true, confirmation: plan.quote.confirmation };
}
const structured = '* 최종 보고서 작성 - 1명 (선하)';
const agreed = [
  '민지: PPT는 누가 할까요?',
  '수현: 제가 해볼까요?',
  '민지: 좋아요. 수현님이 맡아 주세요.',
  '수현: 네, 제가 할게요.',
];
const cases = [
  {
    name: '정리된 회의록에서 제목·후보·인원 추출, 별도 수행 조건 없음',
    lines: [structured], ext: 'md',
    items: [task('최종 보고서 작성', [ref(1, structured)], { assigneeNames: ['선하'], headcount: 1, details: '최종 보고서를 작성합니다.' })],
    expected: [['최종 보고서 작성', ['선하'], 'unclear']],
  },
  {
    name: '자유 대화에서 요약, 최종 결정, 미해결 논의, 일정 및 확인 항목',
    lines: ['민지: 인터뷰는 5명으로 할까요?', '수현: 네, 5명으로 진행하죠.', '민지: 예산은 아직 확인하지 못했어요.',
      '민지: 다음 회의는 2026년 12월 8일 오후 3시예요.'],
    summary: '인터뷰를 5명으로 진행하며 예산은 미정입니다.',
    items: [
      task('인터뷰 5명 진행', [ref(1, '인터뷰는 5명으로 할까요?'), ref(2, '5명으로 진행하죠.')], { category: 'decision', agreement: 'confirmed' }),
      task('예산 논의 보류', [ref(3, '예산은 아직 확인하지 못했어요.')], { category: 'unresolved' }),
      task('예산 확인', [ref(3, '예산은 아직 확인하지 못했어요.')], { category: 'verification' }),
      task('다음 회의', [ref(4, '2026년 12월 8일 오후 3시')], {
        category: 'schedule', dateExpression: '2026년 12월 8일 오후 3시', datePrecision: 'time', dueAt: '2026-12-08T15:00:00+09:00',
      }),
    ],
    expected: [['인터뷰 5명 진행', [], 'confirmed'], ['예산 논의 보류', [], 'unclear'], ['예산 확인', [], 'unclear'], ['다음 회의', [], 'unclear']],
  },
  {
    name: '질문, 제안, 배정, 수락을 함께 읽고 담당 합의 표시',
    lines: agreed,
    items: [task('PPT 제작', [ref(1, 'PPT는 누가 할까요?'), ref(3, '수현님이 맡아 주세요.'), ref(4, '제가 할게요.')], {
      assigneeNames: ['수현'], agreement: 'confirmed',
    })],
    expected: [['PPT 제작', ['수현'], 'confirmed']],
  },
  {
    name: '업무 제안 뒤 수락하지 않은 담당 후보',
    lines: ['민지: PPT는 수현님이 하면 어떨까요?', '수현: 아직 잘 모르겠어요.'],
    items: [task('PPT 제작', [ref(1, 'PPT는 수현님이 하면 어떨까요?'), ref(2, '아직 잘 모르겠어요.')], {
      assigneeNames: ['수현'], agreement: 'proposed', uncertainty: '수현의 수락 여부를 확인하세요.',
    })],
    expected: [['PPT 제작', ['수현'], 'proposed']],
  },
  {
    name: '후속 변경에서 기존 합의가 철회되고 새 담당자 확정',
    lines: [...agreed, '수현: 일정이 겹쳐 PPT는 못 맡겠어요.', '민지: 그럼 제가 맡을게요.'],
    items: [task('PPT 제작', [ref(1, 'PPT는 누가 할까요?'), ref(5, 'PPT는 못 맡겠어요.'), ref(6, '그럼 제가 맡을게요.')], {
      assigneeNames: ['민지'], agreement: 'confirmed',
    })],
    expected: [['PPT 제작', ['민지'], 'confirmed']],
  },
  {
    name: '명시적 날짜는 서울 날짜와 원문을 보존',
    lines: ['발표 자료를 2026년 12월 20일까지 제출합니다.'],
    items: [task('발표 자료 제출', [ref(1, '발표 자료를 2026년 12월 20일까지 제출합니다.')], {
      dateExpression: '2026년 12월 20일까지', dueAt: '2026-12-20T00:00:00+09:00', datePrecision: 'date',
    })],
    expected: [['발표 자료 제출', [], 'unclear']], due: '2026-12-20T00:00:00+09:00',
  },
  {
    name: '기준일 없는 상대 표현은 모델이 날짜를 보내도 제거',
    lines: ['질문지는 금요일까지 작성해 주세요.'],
    items: [task('질문지 작성', [ref(1, '질문지는 금요일까지 작성해 주세요.')], {
      dateExpression: '금요일까지', dueAt: '2026-12-04T00:00:00+09:00', datePrecision: 'date',
    })],
    expected: [['질문지 작성', [], 'unclear']], due: null,
  },
  {
    name: '업무가 없는 잡담',
    lines: ['민지: 오늘 날씨 좋다.', '진우: 그러게요!'],
    items: [], expected: [],
  },
  {
    name: '같은 업무 반복 발화를 하나로 통합',
    lines: ['민지: 질문지 작성은 제가 할게요.', '민지: 질문지 작성은 제가 할게요.', '수현: 질문지 작성 민지님 확인했어요.'],
    items: [task('질문지 작성', [ref(1, '질문지 작성은 제가 할게요.'), ref(3, '질문지 작성 민지님 확인했어요.')], {
      assigneeNames: ['민지'], agreement: 'confirmed',
    })],
    expected: [['질문지 작성', ['민지'], 'confirmed']],
  },
  {
    name: '카카오톡 TXT는 발화자, 시각, 여러 줄과 절대 원문 위치를 보존',
    lines: ['--------------- 2026년 12월 1일 화요일 ---------------', '[오후 3:45] 민지 : 내일 자료를 공유할게요.', '파일은 PDF로 올릴게요.'],
    items: [task('자료 공유', [ref(2, '내일 자료를 공유할게요.'), ref(2, '파일은 PDF로 올릴게요.')], {
      assigneeNames: ['민지'], dateExpression: '내일', datePrecision: 'date', dateBasis: ref(2, '내일 자료를 공유할게요.'),
      requirements: 'PDF 파일로 공유', dueAt: '2026-12-02T00:00:00+09:00',
    })],
    expected: [['자료 공유', ['민지'], 'unclear']], due: '2026-12-02T00:00:00+09:00', speaker: '민지',
  },
  {
    name: '카카오톡 CSV는 발화자, 시각, 줄 번호와 따옴표 보존',
    ext: 'csv',
    lines: ['Date,User,Message', '2026-12-01 15:45:00,민지,"제가 발표 자료, ""초안""을 공유할게요."'],
    items: [task('발표 자료 초안 공유', [ref(2, '제가 발표 자료, "초안"을 공유할게요.')], {
      assigneeNames: ['민지'], agreement: 'confirmed',
    })],
    expected: [['발표 자료 초안 공유', ['민지'], 'confirmed']], speaker: '민지',
  },
];

for (const fixture of cases) {
  test(fixture.name, async () => {
    const input = analysisInput({ originalName: '기록.' + (fixture.ext || 'txt'), text: fixture.lines.join('\n') });
    const plan = prepareAnalysis(input.messages);
    const summaryEvidence = fixture.summary ? fixture.items[0].evidence : [];
    const { service, calls } = harness([response(fixture.items, fixture.summary || '', summaryEvidence)]);
    const result = await service.analyze(plan, confirm(plan));
    assert.equal(result.summary, fixture.summary || '');
    assert.deepEqual(result.items.map(({ title, assigneeNames, agreement }) => [title, assigneeNames, agreement]), fixture.expected);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].messages.length, input.messages.length);
    if ('due' in fixture) assert.equal(result.items[0].dueAt, fixture.due);
    if (fixture.speaker) {
      assert.equal(result.items[0].evidence[0].speaker, fixture.speaker);
      assert.equal(result.items[0].evidence[0].occurredAt, '2026-12-01T06:45:00.000Z');
    }
    if (fixture.ext === 'md') {
      assert.equal(result.items[0].headcount, 1);
      assert.equal(result.items[0].requirements, '');
    }
  });
}

test('each cost gate, external consent and changed estimate block any SDK initialization', async () => {
  const plan = prepareAnalysis([{ content: structured, lineNumber: 1 }]);
  for (const flag of ['OPENAI_ENABLED', 'OPENAI_COST_CONFIRMED', 'OPENAI_RECORD_ANALYSIS_ENABLED', 'OPENAI_API_KEY']) {
    const service = createRecordAnalysis({
      env: { ...enabled, [flag]: '' }, createClient: () => assert.fail('Unexpected OpenAI client'),
    });
    await assert.rejects(service.analyze(plan, confirm(plan)), { status: 503 });
  }
  const { service, calls } = harness([]);
  const changed = prepareAnalysis([{ content: '변경된 기록', lineNumber: 1 }]);
  await assert.rejects(service.analyze(plan, { ...confirm(plan), externalConsent: false }), { status: 400 });
  await assert.rejects(service.analyze(changed, confirm(plan)), { status: 400 });
  assert.equal(calls.length, 0);
});

test('incomplete, refused, invalid schema, duplicate, invented names, evidence and absolute dates fail closed', async () => {
  const content = '민지가 2026년 12월 20일까지 보고서를 작성합니다.';
  const first = task('보고서 작성', [ref(1, content)]);
  const plan = prepareAnalysis([{ content, lineNumber: 1 }]);
  for (const reply of [
    { status: 'incomplete', output_text: '{}' },
    { status: 'completed', output: [{ content: [{ type: 'refusal' }] }], output_text: '{}' },
    { status: 'completed', output_text: 'invalid JSON' },
    { summary: '항목 누락' },
    response([first, first]),
    response([{ ...first, assigneeNames: ['없는 이름'] }]),
    response([{ ...first, evidence: [ref(2, content)] }]),
    response([{ ...first, evidence: [ref(1, '없는 인용')] }]),
    response([{ ...first, dateExpression: '2026년 12월 20일까지', datePrecision: 'date', dueAt: '2026-12-21T00:00:00+09:00' }]),
  ]) {
    const { service } = harness([reply]);
    await assert.rejects(service.analyze(plan, confirm(plan)), { code: 'RECORD_ANALYSIS_INVALID_OUTPUT' });
  }
});

test('name matching distinguishes exact matches, duplicates and unregistered nicknames', () => {
  assert.deepEqual(matchAssignees(['선하', '수현', '별명'], [
    { display_name: '선하' }, { display_name: '수현' }, { display_name: '수현' },
  ]), [
    { name: '선하', status: 'exact' }, { name: '수현', status: 'ambiguous' }, { name: '별명', status: 'unmatched' },
  ]);
});

test('large records have a bounded quote, overlapping chunks and a full-context reconciliation call', async () => {
  const messages = Array.from({ length: 190 }, (_, index) => ({
    lineNumber: index + 1, content: `내용 ${index} ` + '가'.repeat(82),
  }));
  messages[0].content = '수현: 제가 PPT를 맡을게요.';
  messages.at(-1).content = '민지: 변경됐어요. PPT는 제가 맡을게요.';
  const plan = prepareAnalysis(messages);
  assert.ok(plan.chunks.length > 1);
  assert.equal(plan.quote.requests, plan.chunks.length + 1);
  assert.ok(plan.quote.estimatedUsd > 0);
  assert.equal(plan.chunks[0].at(-1), plan.chunks[1][3]);
  const early = task('PPT 제작', [ref(1, messages[0].content)], { assigneeNames: ['수현'], agreement: 'confirmed' });
  const final = task('PPT 제작', [ref(1, messages[0].content), ref(190, messages.at(-1).content)], {
    assigneeNames: ['민지'], agreement: 'confirmed',
  });
  const replies = plan.chunks.map((_, index) => response(index === 0 ? [early] : []));
  const { service, calls } = harness([...replies, response([final])]);
  assert.equal((await service.analyze(plan, confirm(plan))).items[0].assigneeNames[0], '민지');
  assert.equal(calls.length, plan.quote.requests);
  assert.equal(calls.at(-1).messages.length, 190);
  assert.deepEqual(calls.at(-1).hints, [{ title: 'PPT 제작', category: 'task', lines: [1] }]);
  assert.throws(() => prepareAnalysis([{ lineNumber: 1, content: '가'.repeat(24000) }]), { code: 'RECORD_ANALYSIS_LIMIT' });
  assert.throws(() => analysisInput({ originalName: '긴 기록.txt', text: '가'.repeat(40000) }), { code: 'RECORD_ANALYSIS_LIMIT' });
});
