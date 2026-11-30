const { classifyQuestion, normalizeQuestion } = require('./classifier');

const statusLabel = { not_started: '시작 전', in_progress: '진행 중', completed: '완료', blocked: '보류' };
const dateTime = (value) => value ? new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : '마감일 미등록';
const sourceForTask = (task) => ({ type: 'task', id: task.id, label: task.title });

function listTasksAnswer(title, rows, emptyText) {
  if (!rows.length) return { answer: emptyText, sources: [] };
  return {
    answer: `${title} (${rows.length}건)\n${rows.map((task) => `• ${task.title} · ${task.assignee_name || '담당자 미지정'} 담당 · ${statusLabel[task.status] || task.status} · 마감 ${dateTime(task.due_at)} · 제출 ${task.submission_count ? `${task.submission_count}건` : '없음'}`).join('\n')}`,
    sources: rows.map(sourceForTask)
  };
}

async function answerProjectQuestion(question, tools) {
  const intent = classifyQuestion(question);
  if (intent.type === 'unsupported' || intent.type === 'private_letter') {
    return { answer: intent.reason, sources: [], intent: intent.type };
  }
  if (intent.type === 'project_tasks') {
    return { ...listTasksAnswer('이 프로젝트의 업무 목록', await tools.getProjectTasks(), '이 프로젝트에 등록된 업무가 없습니다.'), intent: intent.type };
  }
  if (intent.type === 'my_tasks') {
    return { ...listTasksAnswer('내 담당 업무', await tools.getMyTasks(), '현재 로그인한 사용자가 담당하는 업무가 없습니다.'), intent: intent.type };
  }
  if (intent.type === 'pending_submissions') {
    const rows = await tools.getPendingSubmissions({ teamScope: intent.teamScope });
    const scopeLabel = intent.teamScope ? '프로젝트 전체에서 미제출' : '내 담당 업무 중 미제출';
    return { ...listTasksAnswer(scopeLabel, rows, `${scopeLabel} 업무가 없습니다.`), intent: intent.type };
  }
  if (intent.type === 'upcoming_deadlines') {
    const rows = await tools.getUpcomingDeadlines({ days: 7, teamScope: true });
    return { ...listTasksAnswer('앞으로 7일 이내 마감이며 완료되지 않은 업무', rows, '앞으로 7일 이내 마감인 미완료 업무가 없습니다.'), intent: intent.type };
  }
  if (intent.type === 'overdue_tasks') {
    const rows = await tools.getOverdueTasks({ teamScope: true });
    return { ...listTasksAnswer('마감이 지났고 완료되지 않은 업무', rows, '마감이 지난 미완료 업무가 없습니다.'), intent: intent.type };
  }
  if (intent.type === 'member_tasks') {
    const members = await tools.getProjectMembers();
    const normalized = normalizeQuestion(question);
    const matched = members.filter((member) => normalized.includes(normalizeQuestion(member.display_name)));
    if (matched.length !== 1) {
      return { answer: matched.length ? '같은 이름의 프로젝트 멤버가 여러 명입니다. 이메일이나 더 구체적인 이름으로 질문해 주세요.' : '현재 프로젝트 멤버 이름을 질문에 포함해 주세요. 멤버 목록 밖의 업무는 조회할 수 없습니다.', sources: [], intent: intent.type };
    }
    const rows = await tools.getMemberTasks(matched[0].id);
    return { ...listTasksAnswer(`${matched[0].display_name} 담당 업무`, rows, `${matched[0].display_name}님이 담당하는 업무가 없습니다.`), intent: intent.type };
  }
  if (intent.type === 'project_decisions') {
    const rows = await tools.getProjectDecisions();
    return {
      answer: rows.length ? `Neon에 승인 상태로 저장된 확정 결정 ${rows.length}건입니다. 검토되지 않은 제안은 확정 결정에 포함하지 않았습니다.\n${rows.map((item) => `• ${item.details || item.title} · 기록 ${item.original_name} · 승인 ${dateTime(item.reviewed_at)}`).join('\n')}` : 'Neon에서 승인된 확정 결정 기록을 찾지 못했습니다.',
      sources: rows.map((item) => ({ type: 'decision', id: item.id, label: item.original_name, evidence: item.evidence || [] })), intent: intent.type
    };
  }
  if (intent.type === 'unresolved_issues') {
    const rows = await tools.getUnresolvedIssues();
    return {
      answer: rows.length ? `Neon에 승인된 쟁점·미결정 항목 ${rows.length}건입니다. 별도의 해결 상태 필드는 없어 이후 해결 여부는 확인할 수 없습니다.\n${rows.map((item) => `• ${item.details || item.title} · ${item.category === 'issue' ? '쟁점' : '미결정'} · ${item.original_name}`).join('\n')}` : '승인된 쟁점 또는 미결정 기록이 없습니다.',
      sources: rows.map((item) => ({ type: item.category, id: item.id, label: item.original_name, evidence: item.evidence || [] })), intent: intent.type
    };
  }
  if (intent.type === 'recent_records') {
    const rows = await tools.getRecentRecords();
    return {
      answer: rows.length ? `최근 프로젝트 기록 ${rows.length}건입니다. 원문 내용은 여기서 불러오지 않습니다.\n${rows.map((item) => `• ${item.original_name} · ${item.record_type === 'analysis_draft' ? `${item.source_kind || ''} 분석 ${item.record_status}` : `저장 기록 ${item.record_status}`} · ${dateTime(item.created_at)}`).join('\n')}` : '이 프로젝트에 저장 또는 분석된 기록이 없습니다.',
      sources: rows.map((item) => ({ type: item.record_type, id: item.id, label: item.original_name })), intent: intent.type
    };
  }
  if (intent.type === 'task_submission_status') {
    const tasks = await tools.getProjectTasks();
    const normalized = normalizeQuestion(question);
    const matches = tasks.filter((task) => normalized.includes(normalizeQuestion(task.title)));
    if (!matches.length) return { answer: '업무 제출 현황을 찾지 못했습니다. 프로젝트에 등록된 업무명을 질문에 포함해 주세요.', sources: [], intent: intent.type };
    if (matches.length > 1) return { answer: `업무명이 겹칩니다. 정확한 업무명을 지정해 주세요: ${matches.map((task) => task.title).join(', ')}`, sources: matches.map(sourceForTask), intent: intent.type };
    const result = await tools.getTaskSubmissionStatus({ title: matches[0].title });
    if (!result.task) return { answer: '해당 업무를 이 프로젝트에서 하나로 특정하지 못했습니다.', sources: [], intent: intent.type };
    const task = result.task;const submissions = result.submissions;
    return {
      answer: `${task.title} · 제출 ${submissions.length ? `${submissions.length}건` : '없음'} · 업무 상태 ${statusLabel[task.status] || task.status} · 마감 ${dateTime(task.due_at)}${submissions.length ? `\n${submissions.map((row) => `• ${row.submission_type === 'file' ? row.original_name : '외부 링크'} · ${dateTime(row.submitted_at)} · ${row.is_late ? '지각 제출' : '정시 제출'}`).join('\n')}` : ''}`,
      sources: [sourceForTask(task), ...submissions.map((row) => ({ type: 'submission', label: row.submission_type === 'file' ? row.original_name : '외부 링크', createdAt: row.submitted_at }))], intent: intent.type
    };
  }
  return { answer: '이 질문 형식은 지원하지 않습니다. 업무·제출·마감·결정·쟁점·최근 기록을 질문해 주세요.', sources: [], intent: 'unsupported' };
}

module.exports = { answerProjectQuestion, dateTime };
