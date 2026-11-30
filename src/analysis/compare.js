function normalize(value) {
  return String(value || '')
    .normalize('NFKC')
    .toLocaleLowerCase('ko-KR')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function tokenSet(value) {
  return new Set(normalize(value).split(' ').filter((token) => token.length > 1));
}

function bigramSet(value) {
  const compact = normalize(value).replace(/\s/g, '');
  const result = new Set();
  for (let index = 0; index < compact.length - 1; index += 1) result.add(compact.slice(index, index + 2));
  return result;
}

function jaccard(left, right) {
  if (!left.size || !right.size) return 0;
  let intersection = 0;
  for (const value of left) if (right.has(value)) intersection += 1;
  return intersection / (left.size + right.size - intersection);
}

function textSimilarity(left, right) {
  return 0.55 * jaccard(tokenSet(left), tokenSet(right)) + 0.45 * jaccard(bigramSet(left), bigramSet(right));
}

function compareTaskCandidate(item, tasks, evidence = []) {
  const source = [item.details, item.requirements, ...evidence.map((row) => row.excerpt)].filter(Boolean).join(' ');
  const meaningfulTitle = !/^(새 업무 후보|확정된 결정 후보|주요 논의 발췌)$/.test(item.title || '') ? item.title : '';
  const candidates = tasks.map((task) => {
    const existingText = [task.description, task.requirements].filter(Boolean).join(' ');
    const titleScore = textSimilarity(meaningfulTitle || source, task.title);
    const contentScore = textSimilarity(source, `${task.title} ${existingText}`);
    const sameAssignee = Boolean(item.assignee_id && task.assignee_id && item.assignee_id === task.assignee_id);
    const sameDueDate = Boolean(item.due_at && task.due_at && new Date(item.due_at).getTime() === new Date(task.due_at).getTime());
    const assigneeSignal = sameAssignee ? 1 : item.assignee_name && task.assignee_name
      ? (normalize(item.assignee_name) === normalize(task.assignee_name) ? 0.8 : 0.25)
      : 0.4;
    const dueSignal = sameDueDate ? 1 : item.due_at && task.due_at ? 0.35 : 0.4;
    const score = Math.min(1, 0.50 * titleScore + 0.38 * contentScore + 0.07 * assigneeSignal + 0.05 * dueSignal);
    const reasons = [];
    if (titleScore >= 0.2) reasons.push('업무 제목과 후보 내용에 공통 표현이 있습니다.');
    if (contentScore >= 0.18) reasons.push('설명·수행 조건·원문 근거에서 내용이 겹칩니다.');
    if (item.assignee_name && task.assignee_name && normalize(item.assignee_name) !== normalize(task.assignee_name)) reasons.push('담당자 변경 가능성이 있습니다.');
    if (item.due_at && task.due_at && !sameDueDate) reasons.push('마감일 변경 가능성이 있습니다.');
    if (item.requirements && task.requirements && textSimilarity(item.requirements, task.requirements) < 0.25) reasons.push('수행 조건이 달라졌거나 표현이 달라 확인이 필요합니다.');
    return {
      taskId: task.id,
      title: task.title,
      description: task.description,
      requirements: task.requirements,
      assigneeId: task.assignee_id,
      assigneeName: task.assignee_name,
      dueAt: task.due_at,
      status: task.status,
      updatedAt: task.updated_at,
      score: Number(score.toFixed(3)),
      possibleDuplicate: score >= 0.16,
      reasons
    };
  }).sort((left, right) => right.score - left.score).slice(0, 5);
  const best = candidates[0];
  const uncertain = !best || best.score < 0.16 || best.score < 0.32 || item.confidence === 'low' || Boolean(item.uncertainty);
  const type = !best || best.score < 0.16 ? 'new_candidate' : 'possible_duplicate';
  const changes = best && best.score >= 0.16 ? {
    assignee: item.assignee_id || item.assignee_name
      ? { changed: normalize(item.assignee_name || '') !== normalize(best.assigneeName || '') || Boolean(item.assignee_id && item.assignee_id !== best.assigneeId), from: best.assigneeName || null, to: item.assignee_display_name || item.assignee_name || null }
      : { changed: false, from: best.assigneeName || null, to: null },
    dueDate: item.due_at ? { changed: !sameInstant(item.due_at, best.dueAt), from: best.dueAt, to: item.due_at } : { changed: false, from: best.dueAt, to: null },
    content: { possibleChange: textSimilarity(source, `${best.title} ${best.description} ${best.requirements}`) < 0.82, from: `${best.description || ''}\n${best.requirements || ''}`.trim(), to: source }
  } : null;
  return { type, uncertain, candidates, bestMatch: best || null, changes, mockNotice: '규칙 기반 비교는 참고 제안입니다. 자동으로 업무를 생성하거나 수정하지 않습니다.' };
}

function sameInstant(left, right) {
  return Boolean(left && right && new Date(left).getTime() === new Date(right).getTime());
}

module.exports = { normalize, textSimilarity, compareTaskCandidate };
