const dayMillis = 24 * 60 * 60 * 1000;

function parseKoreanDue(text, now = new Date()) {
  const normalized = text.replace(/\s+/g, ' ');
  let year, month, day, match;
  match = normalized.match(/(20\d{2})[./년 -]\s*(\d{1,2})[./월 -]\s*(\d{1,2})일?/);
  if (match) [, year, month, day] = match;
  else {
    match = normalized.match(/(\d{1,2})월\s*(\d{1,2})일/);
    if (match) { year = String(now.getUTCFullYear()); [, month, day] = match; }
    else if (/내일/.test(normalized)) {
      const tomorrow = new Date(now.getTime() + dayMillis);
      year = String(tomorrow.getUTCFullYear()); month = String(tomorrow.getUTCMonth() + 1); day = String(tomorrow.getUTCDate());
    } else if (/오늘/.test(normalized)) {
      year = String(now.getUTCFullYear()); month = String(now.getUTCMonth() + 1); day = String(now.getUTCDate());
    } else return null;
  }
  let hour = 23, minute = 59;
  const time = normalized.match(/(오전|오후)?\s*(\d{1,2})\s*시(?:\s*(\d{1,2})\s*분?)?/);
  if (time) {
    hour = Number(time[2]); minute = Number(time[3] || 0);
    if (time[1] === '오후' && hour < 12) hour += 12;
    if (time[1] === '오전' && hour === 12) hour = 0;
  }
  const values = [Number(year), Number(month), Number(day), hour, minute];
  if (values.some((value) => !Number.isInteger(value)) || values[1] < 1 || values[1] > 12 || values[2] < 1 || values[2] > 31 || hour > 23 || minute > 59) return null;
  const date = new Date(Date.UTC(values[0], values[1] - 1, values[2], hour - 9, minute));
  if (date.getUTCFullYear() !== values[0] || date.getUTCMonth() !== values[1] - 1 || date.getUTCDate() !== values[2]) return null;
  return date.toISOString();
}

function mockAnalyze(messages, now = new Date()) {
  const items = [];
  const add = (message, category, title, details, fields = {}) => {
    items.push({
      category, title: title.slice(0, 180), details: details.slice(0, 3000),
      assigneeName: fields.assigneeName || null, dueAt: fields.dueAt || null,
      requirements: fields.requirements || '', notes: fields.notes || '', nextStep: fields.nextStep || '',
      confidence: fields.confidence || 'low', uncertainty: fields.uncertainty || '규칙 기반 Mock 분류이며 실제 AI 분석이 아닙니다.',
      evidence: [{ lineNumber: message.lineNumber || null, excerpt: message.content.slice(0, 1000) }]
    });
  };

  for (const message of messages.slice(0, 1000)) {
    const text = message.content.trim();
    if (!text) continue;
    const hasDecision = /(결정|확정|하기로|진행하기로|선정|채택|합의|동의|결론)/.test(text);
    const hasUnresolved = /(보류|미정|미결|검토 필요|추후|다음 회의|아직 정하지|결정되지|확인 필요)/.test(text);
    const hasIssue = /(문제|쟁점|우려|위험|리스크|어렵|오류|장애|걱정)/.test(text);
    const hasTask = /(해야|맡|담당|준비|작성|조사|제출|정리|수정|완료|만들|진행할|확인할|예약할|보내|수집)/.test(text);
    const hasNext = /(다음 단계|다음으로|후속|액션 아이템|next step)/i.test(text);
    const assigneeMatch = text.match(/^\s*([가-힣A-Za-z]{2,16})(?:님)?(?:이|가|은|는)\s+/);
    const firstPersonCommitment = /(제가|내가|맡을게|하겠습니다|할게요|준비할게|정리할게)/.test(text);
    const assigneeName = assigneeMatch?.[1] || (firstPersonCommitment ? message.speaker : null) || null;
    const dueAt = parseKoreanDue(text, now);
    const confidence = (dueAt && assigneeName) ? 'medium' : (hasDecision || hasUnresolved) ? 'medium' : 'low';
    if (hasDecision) add(message, 'decision', '확정된 결정 후보', text, { confidence, uncertainty: 'Mock 규칙이 결정 표현을 찾았습니다. 승인 전에 발화 맥락을 확인하세요.' });
    if (hasIssue) add(message, 'issue', '쟁점 후보', text, { confidence, uncertainty: 'Mock 규칙이 우려·문제 표현을 찾았습니다. 맥락 확인이 필요합니다.' });
    if (hasUnresolved) add(message, 'unresolved', '미결정·보류 후보', text, { confidence, uncertainty: 'Mock 규칙이 미결정 표현을 찾았습니다. 현재 상태를 확인하세요.', nextStep: '담당자와 다음 확인 시점을 정합니다.' });
    if (hasTask) add(message, 'task', '새 업무 후보', text, {
      assigneeName, dueAt, confidence: dueAt && assigneeName ? 'medium' : 'low',
      requirements: text,
      notes: !assigneeName ? '담당자가 분명하지 않습니다. 승인 전에 담당자를 지정하세요.' : '',
      uncertainty: !dueAt ? '정확한 마감일을 찾지 못했습니다. 승인 전에 마감일을 입력하세요.' : !assigneeName ? '담당자를 특정하지 못했습니다.' : '규칙 기반 Mock 후보입니다. 원문 근거를 확인하세요.'
    });
    if (hasNext) add(message, 'next_step', '다음 단계 후보', text, { confidence: 'low', nextStep: text, uncertainty: 'Mock 규칙이 후속 단계 표현을 찾았습니다.' });
    if (!hasDecision && !hasIssue && !hasUnresolved && !hasTask && !hasNext && items.length < 5) {
      add(message, 'discussion', '주요 논의 발췌', text, { confidence: 'low', uncertainty: '자동 요약이 아닌 원문 발췌입니다.' });
    }
    if (items.length >= 100) break;
  }
  if (!items.length) {
    items.push({ category: 'discussion', title: '분석 가능한 문장이 없습니다', details: 'TXT/MD 내용을 확인하고 다시 분석해 주세요.', assigneeName: null, dueAt: null, requirements: '', notes: '', nextStep: '', confidence: 'low', uncertainty: 'Mock 분석이 근거 문장을 찾지 못했습니다.', evidence: [] });
  }
  return items;
}

module.exports = { mockAnalyze, parseKoreanDue };
