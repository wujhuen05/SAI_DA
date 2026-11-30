function normalizeQuestion(value) {
  return String(value || '').normalize('NFKC').toLocaleLowerCase('ko-KR').replace(/[\s.,!?~·:;()[\]{}"'“”‘’]+/g, ' ').trim();
}

function classifyQuestion(question) {
  const normalized = normalizeQuestion(question);
  if (!normalized) return { type: 'unsupported', reason: '질문을 입력해 주세요.' };
  if (/(마음의 편지|개인 편지|편지 모드|내 편지)/.test(normalized)) {
    return { type: 'private_letter', reason: '마음의 편지 내용은 프로젝트 조회와 분리되어 있어 이 화면에서 읽거나 공유하지 않습니다.' };
  }
  if (/(제출 현황|제출 상태|제출했|제출 여부)/.test(normalized) && /(업무|과제|자료|결과물)/.test(normalized)) return { type: 'task_submission_status' };
  if (/(아직 제출|미제출|제출하지 않|안 낸|제출 안)/.test(normalized)) {
    return { type: 'pending_submissions', teamScope: /(우리 팀|팀 전체|전체 팀|팀원)/.test(normalized) };
  }
  if (/(확정된 결정|확정 결정|결정 사항|팀의 결정|결정한 내용)/.test(normalized)) return { type: 'project_decisions' };
  if (/(해결되지|미해결|아직 해결|미결정|보류된 쟁점|쟁점|이슈)/.test(normalized)) return { type: 'unresolved_issues' };
  if (/(최근|업로드|분석된|분석한|회의 기록|회의록|카카오톡 기록|협업 기록)/.test(normalized) && /(기록|회의|카카오톡|업로드|분석)/.test(normalized)) return { type: 'recent_records' };
  if (/(마감일|마감|기한)/.test(normalized) && /(지난|지났|초과|연체|늦은|넘긴)/.test(normalized)) return { type: 'overdue_tasks' };
  if (/(마감일|마감|기한)/.test(normalized) && /(임박|다가오|이번 주|곧|예정|\d+일 안|\d+일 이내)/.test(normalized)) return { type: 'upcoming_deadlines' };
  if (/(담당 업무|업무 목록|업무 리스트|모든 업무|전체 업무)/.test(normalized) && /(팀|전체|프로젝트)/.test(normalized)) return { type: 'project_tasks' };
  if (/(담당|맡은)/.test(normalized) && !/(내가|내 업무|제가|나의)/.test(normalized)) return { type: 'member_tasks' };
  if (/(내 업무|내가 담당|제가 담당|내가 맡|나의 업무)/.test(normalized)) return { type: 'my_tasks' };
  if (/(업무 목록|업무 리스트|우리 팀 업무|팀 업무|프로젝트 업무)/.test(normalized)) return { type: 'project_tasks' };
  return { type: 'unsupported', reason: '이 질문 형식은 아직 지원하지 않습니다. 업무·제출·마감·결정·쟁점·최근 기록을 질문해 주세요.' };
}

module.exports = { normalizeQuestion, classifyQuestion };
