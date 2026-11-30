const appContent = document.querySelector('#app-content');
const pageTitle = document.querySelector('#page-title');
const appShell = document.querySelector('#app-shell');
const sidebar = document.querySelector('#sidebar');
const menuToggle = document.querySelector('#menu-toggle');
const mobileScrim = document.querySelector('#mobile-scrim');
const toastRegion = document.querySelector('#toast-region');
const projectDialog = document.querySelector('#project-dialog');
const projectOptions = document.querySelector('#project-options');
const projectDetails = document.querySelector('#selected-project-details');
const projectDialogStatus = document.querySelector('#project-dialog-status');

const mascotAssets = {
  default: ['/assets/mascot/mascot-default.png', '사이:다 기본 캐릭터'],
  wave: ['/assets/mascot/%20mascot-reminder-speak.png', '손을 흔들며 인사하는 사이:다 캐릭터'],
  thinking: ['/assets/mascot/mascot-thinking-confused.png', '생각하는 사이:다 캐릭터'],
  speech: ['/assets/mascot/mascot-saying.png', '말풍선과 함께 대화하는 사이:다 캐릭터'],
  success: ['/assets/mascot/mascot-good.png', '엄지척하는 사이:다 캐릭터'],
  alert: ['/assets/mascot/mascot-reminder-warning.png', '느낌표로 알리는 사이:다 캐릭터'],
  worried: ['/assets/mascot/mascot-difficulty.png', '걱정하는 사이:다 캐릭터'],
  sleeping: ['/assets/mascot/mascot-tired.png', '잠자는 사이:다 캐릭터']
};

const labels = {
  home: '내 홈',
  dashboard: '프로젝트 대시보드',
  tasks: '업무와 제출',
  records: '기록 분석',
  assistant: '내 AI 도우미'
};

let tasks = [];
let dashboardData = null;
let dashboardError = '';
let dashboardLoading = false;
let dashboardFetchedAt = 0;
let tasksFetchedAt = 0;
let recordItems = [];
let storageUsage = null;
let storageAvailable = false;
let selectedRecordFile = null;
let analysisDrafts = [];
let activeAnalysisDraft = null;
let taskComparisons = [];
let recordHistoryDiff = null;
let assistantMessages = [];
let assistantConversationId = null;
let assistantLoadedProjectId = null;
let assistantLoading = false;
let assistantSending = false;
let letterRecipients = [];
let letterInbox = [];
let letterOriginal = '';
let letterDraft = '';
let letterModeNote = '';
let activeLetter = null;
let letterRequestKey = null;
let letterSending = false;
let submissionHistory = {};
let activeSubmissionTask = null;
const taskStatusLabel = { not_started: '시작 전', in_progress: '진행 중', completed: '완료', blocked: '보류' };

let currentView = 'home';
let currentMode = 'chat';
let currentFilter = '전체';
let currentUser = null;
let projects = [];
let currentProject = null;
let projectMembers = [];

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
}

function taskRow(task) {
  return `<article class="task-row" data-open-task="${task.id}">
    <div class="task-main"><strong class="task-title">${escapeHtml(task.title)}</strong><div class="task-meta"><span class="task-owner"><span class="mini-avatar">${escapeHtml((task.assigneeName || '미').slice(0, 1))}</span>${escapeHtml(task.assigneeName || '미지정')} 담당</span><span>${taskStatusLabel[task.status] || task.status}</span></div></div>
    <div class="task-side"><span class="due-label">${seoulTime(task.dueAt)}</span><span class="tag ${task.submissionCount ? 'green' : 'amber'}">${task.submissionState?escapeHtml(taskSubmissionSummary(task)):(task.submissionCount ? `제출 ${task.submissionCount}건` : '미제출')}</span></div>
  </article>`;
}

function taskSubmissionSummary(task,remainingOverride) {
  const state=task.submissionState||task.submission_state;
  const latest=task.latestSubmissionAt||task.latest_submission_at;
  const dueAt=task.dueAt||task.due_at;
  if(state==='late_submitted')return `지각 제출 · ${seoulTime(latest)}`;
  if(state==='submitted')return `제출 완료 · ${seoulTime(latest)}`;
  const seconds=remainingOverride===undefined?Number(task.secondsToDue??task.seconds_to_due??0)-Math.floor((Date.now()-(task.seconds_to_due!==undefined?dashboardFetchedAt:tasksFetchedAt))/1000):remainingOverride;
  if(state==='overdue'||seconds<0)return `미제출 · 마감 초과 ${compactDuration(seconds)}`;
  if(state==='deadline_soon')return `미제출 · 마감까지 ${compactDuration(seconds)}`;
  return `미제출 · 마감 ${seoulTime(dueAt)}`;
}

function taskDetail(task) {
  const submissionMascot = task.submissionCount ? 'success' : 'worried';
  const submissionImage = submissionMascot ? mascotImage(submissionMascot, 'submission-mascot') : '';
  const elapsed=Math.floor((Date.now()-tasksFetchedAt)/1000);
  const remaining=Number(task.secondsToDue||0)-elapsed;
  const submissionLabel=taskSubmissionSummary(task,remaining);
  return `<article class="task-detail">
    <div class="task-detail-header"><div><h3>${escapeHtml(task.title)}</h3><p>${escapeHtml(task.description || '업무 설명 없음')}</p><p><strong>수행 조건:</strong> ${escapeHtml(task.requirements || '별도 조건 없음')}</p></div><span class="tag">${taskStatusLabel[task.status]}</span></div>
    <div class="task-detail-body"><div class="detail-meta"><span>담당 <strong>${escapeHtml(task.assigneeName || '미지정')}</strong></span><span>마감 <strong>${seoulTime(task.dueAt)}</strong></span><label>진행 상태 <select data-task-status="${task.id}">${Object.entries(taskStatusLabel).map(([v,l])=>`<option value="${v}" ${task.status===v?'selected':''}>${l}</option>`).join('')}</select></label></div>
      <div class="submission-box"><span class="submission-label">결과물 · ${submissionLabel}${task.submissionCount?` · 전체 이력 ${task.submissionCount}건`:``}</span><form class="submission-form" data-submit-task="${task.id}"><select name="submissionType" data-submission-mode><option value="file" ${storageAvailable?'':'disabled'}>파일 업로드 (최대 50MB)${storageAvailable?'':' · Storage 연결 필요'}</option><option value="link" ${storageAvailable?'':'selected'}>외부 공유 링크</option></select><input type="file" name="file" accept=".pdf,.pptx,.docx,application/pdf,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/vnd.openxmlformats-officedocument.wordprocessingml.document" ${storageAvailable?'required':'disabled hidden'}><input type="url" name="url" maxlength="2048" placeholder="https://drive.google.com/..." ${storageAvailable?'hidden':'required'}><button class="button secondary" type="submit">제출 / 재제출</button></form><p class="upload-footnote">${storageAvailable?'파일 업로드 또는 HTTPS 링크로 제출할 수 있습니다.':'현재 Supabase Storage 미연결로 파일 업로드는 사용할 수 없습니다. HTTPS 외부 링크 제출은 가능합니다.'} 외부 링크는 서버가 열거나 다운로드하지 않습니다. 제출 전에 공유 링크 권한을 프로젝트 팀원이 열 수 있는지 직접 확인하세요.</p><button type="button" class="text-button" data-history="${task.id}">제출 이력 ${task.mySubmissionCount ? `(${task.mySubmissionCount})` : ''}</button><div class="submission-state">${submissionImage}<p>마감 시각 ${seoulTime(task.dueAt)} 기준으로 서버가 정시·지각을 판정합니다. 제출은 업무 상태를 완료로 바꾸지 않습니다.</p><div id="submission-history-${task.id}"></div></div></div>
    </div>
  </article>`;
}

async function apiRequest(url, options = {}) {
  const isForm = options.body instanceof FormData;
  const response = await fetch(url, {
    credentials: 'same-origin',
    ...options,
    headers: { ...(isForm ? {} : { 'Content-Type': 'application/json' }), ...options.headers }
  });
  const payload = response.status === 204 ? {} : await response.json().catch(() => ({}));
  if (response.status === 401) {
    window.location.replace('/login.html');
    throw new Error('로그인이 필요합니다.');
  }
  if (!response.ok) {
    const error = new Error(payload.message || '요청을 처리하지 못했습니다.');
    error.status = response.status;
    error.code = payload.error;
    throw error;
  }
  return payload;
}

async function fileDigest(file) {
  const hash=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
  return [...new Uint8Array(hash)].map((v)=>v.toString(16).padStart(2,'0')).join('');
}
async function uploadWithSignedUrl(file, signed) {
  const response=await fetch(signed.uploadUrl,{method:'PUT',headers:{'Content-Type':file.type||'application/octet-stream'},body:file});
  if(!response.ok)throw new Error('Supabase Storage 업로드에 실패했습니다. 버킷 설정과 Free 플랜 저장 한도를 확인해 주세요.');
}
function fileMime(file) {
  if(file.type)return file.type;
  return ({pdf:'application/pdf',pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',txt:'text/plain',md:'text/markdown'})[file.name.split('.').pop().toLowerCase()]||'application/octet-stream';
}

async function loadProjectData() {
  if (!currentProject) { tasks = []; recordItems = []; storageUsage=null; analysisDrafts=[]; activeAnalysisDraft=null; taskComparisons=[]; recordHistoryDiff=null; dashboardData=null; dashboardError=''; return; }
  const [taskResult, recordResult, usageResult, analysisResult] = await Promise.all([
    apiRequest(`/api/work/projects/${currentProject.id}/tasks`),
    apiRequest(`/api/work/projects/${currentProject.id}/records`),
    apiRequest(`/api/work/projects/${currentProject.id}/storage-usage`),
    apiRequest(`/api/work/projects/${currentProject.id}/analysis-drafts`)
  ]);
  tasks = taskResult.tasks;
  tasksFetchedAt=Date.now();
  recordItems = recordResult.records;
  storageUsage = usageResult;
  analysisDrafts = analysisResult.drafts;
  if (activeAnalysisDraft && !analysisDrafts.some((draft) => draft.id === activeAnalysisDraft.id)) { activeAnalysisDraft = null; taskComparisons=[]; recordHistoryDiff=null; }
  if (activeAnalysisDraft) activeAnalysisDraft = (await apiRequest(`/api/work/analysis-drafts/${activeAnalysisDraft.id}`)).draft;
  await loadDashboardData(currentProject.id, false);
}

async function loadDashboardData(projectId=currentProject?.id, renderAfter=true) {
  if(!projectId){dashboardData=null;dashboardError='';return;}
  dashboardLoading=true;
  try{
    const data=await apiRequest(`/api/projects/${projectId}/dashboard`);
    if(currentProject?.id===projectId){dashboardData=data;dashboardError='';dashboardFetchedAt=Date.now();}
  }catch(error){if(currentProject?.id===projectId){dashboardData=null;dashboardError=error.message;}}
  finally{
    dashboardLoading=false;
    if(renderAfter&&currentProject?.id===projectId&&currentView==='dashboard')render();
  }
}

function updateProjectChrome() {
  const name = currentProject?.name || '프로젝트 선택';
  document.querySelector('#current-project-name').textContent = name;
  document.querySelector('#breadcrumb-project-name').textContent = name;
}

function setProjectDialogStatus(message, kind = '') {
  projectDialogStatus.textContent = message;
  projectDialogStatus.className = `project-dialog-status${kind ? ` is-${kind}` : ''}`;
}

function renderProjectOptions() {
  if (!projects.length) {
    projectOptions.innerHTML = `<div class="project-empty">${mascotImage('sleeping', 'project-empty-mascot')}<span>아직 참여 중인 프로젝트가 없습니다.</span></div>`;
    return;
  }
  projectOptions.innerHTML = projects.map((project) => `
    <button class="project-option ${project.id === currentProject?.id ? 'is-selected' : ''}" type="button" data-project-id="${project.id}">
      <span class="project-option-icon">${escapeHtml(project.name.slice(0, 1))}</span>
      <span class="project-option-copy"><strong>${escapeHtml(project.name)}</strong><small>${escapeHtml(project.role)} · 멤버 ${project.memberCount}명</small></span>
      <span class="project-option-check" aria-hidden="true">${project.id === currentProject?.id ? '✓' : ''}</span>
    </button>`).join('');
}

function renderProjectDetails() {
  if (!currentProject) {
    projectDetails.innerHTML = '<p class="project-helper">프로젝트를 만들거나 초대 코드로 참여하세요.</p>';
    return;
  }
  const membersMarkup = projectMembers.length
    ? projectMembers.map((member) => `<div class="project-member"><span class="project-member-avatar">${escapeHtml(member.displayName.slice(0, 1))}</span><span class="project-member-copy"><strong>${escapeHtml(member.displayName)}</strong><small>${escapeHtml(member.email)}</small></span><span class="role-badge role-${escapeHtml(member.role)}">${escapeHtml(member.role)}</span></div>`).join('')
    : '<p class="project-helper">멤버 정보를 불러오는 중입니다.</p>';
  const inviteMarkup = currentProject.inviteCode
    ? `<div class="invite-code-row"><span><small>초대 코드</small><strong>${escapeHtml(currentProject.inviteCode)}</strong></span><button class="button secondary" type="button" data-copy-invite>복사</button></div>`
    : '<p class="project-helper">초대 코드는 소유자 또는 관리자만 확인할 수 있습니다.</p>';
  projectDetails.innerHTML = `<div class="selected-project-summary"><strong>${escapeHtml(currentProject.name)}</strong><span>${escapeHtml(currentProject.role)} 권한 · ${escapeHtml(currentProject.description || '설명 없음')}</span></div>${inviteMarkup}<h4>멤버 ${projectMembers.length}명</h4><div class="project-member-list">${membersMarkup}</div>`;
}

async function refreshProjects(preferredId = null) {
  const response = await apiRequest('/api/projects');
  projects = response.projects;
  let savedId = preferredId;
  if (!savedId) {
    try { savedId = localStorage.getItem('saida.selectedProjectId'); } catch { savedId = null; }
  }
  currentProject = projects.find((project) => project.id === savedId) || projects[0] || null;
  if (currentProject) {
    try { localStorage.setItem('saida.selectedProjectId', currentProject.id); } catch { /* Storage is optional. */ }
  } else {
    try { localStorage.removeItem('saida.selectedProjectId'); } catch { /* Storage is optional. */ }
  }
  projectMembers = [];
  updateProjectChrome();
  renderProjectOptions();
  renderProjectDetails();
}

async function selectProject(projectId, { closeDialog = true } = {}) {
  const project = projects.find((item) => item.id === projectId);
  if (!project) return;
  currentProject = project;
  dashboardData=null;dashboardError='';dashboardFetchedAt=0;
  clearLetterDraft(); letterInbox=[]; letterRecipients=[]; activeLetter=null;
  assistantMessages=[];assistantConversationId=null;assistantLoadedProjectId=null;
  projectMembers = [];
  try { localStorage.setItem('saida.selectedProjectId', project.id); } catch { /* Storage is optional. */ }
  updateProjectChrome();
  renderProjectOptions();
  renderProjectDetails();
  try {
    const [detail, members] = await Promise.all([
      apiRequest(`/api/projects/${encodeURIComponent(project.id)}`),
      apiRequest(`/api/projects/${encodeURIComponent(project.id)}/members`)
    ]);
    currentProject = { ...project, ...detail.project };
    projectMembers = members.members;
    await loadProjectData();
    if(currentView==='assistant'&&currentMode==='chat')await loadAssistantConversation(project.id,false);
    if(currentView==='assistant'&&currentMode==='letter')await loadLetterData(project.id);
    renderProjectOptions();
    renderProjectDetails();
    setProjectDialogStatus(closeDialog ? `${currentProject.name} 프로젝트를 선택했습니다.` : '프로젝트를 선택하거나 새 프로젝트를 만들어 보세요.', closeDialog ? 'success' : '');
    if (closeDialog && projectDialog.open) projectDialog.close();
  } catch (error) {
    setProjectDialogStatus(error.message, 'error');
  }
  updateProjectChrome();
  render();
}

async function openProjectDialog() {
  setProjectDialogStatus('프로젝트를 불러오는 중입니다.');
  if (!projectDialog.open) projectDialog.showModal();
  try {
    await refreshProjects(currentProject?.id);
    if (currentProject) {
      await selectProject(currentProject.id, { closeDialog: false });
    }
    else setProjectDialogStatus('프로젝트를 만들거나 초대 코드로 참여할 수 있습니다.');
  } catch (error) {
    setProjectDialogStatus(error.message, 'error');
  }
}

async function initializeApp() {
  try {
    const session = await apiRequest('/api/auth/me');
    const health=await apiRequest('/api/health');
    storageAvailable=Boolean(health.features?.fileStorage);
    const serviceStatus=document.querySelector('#workspace-service-status');
    if(serviceStatus)serviceStatus.textContent=health.database?.connected&&health.database?.migrated
      ? `Neon 연결 · ${storageAvailable?'Storage 연결됨':'파일 Storage 미연결'}`
      : '서비스 설정 확인 필요';
    currentUser = session.user;
    document.querySelector('#profile-name').textContent = currentUser.displayName;
    document.querySelector('#profile-email').textContent = currentUser.email;
    document.querySelector('#profile-initial').textContent = currentUser.displayName.slice(0, 1);
    document.querySelector('#top-avatar').textContent = currentUser.displayName.slice(0, 1);
    await refreshProjects();
    appShell.hidden = false;
    if (currentProject) {
      try { await selectProject(currentProject.id); }
      catch (error) { showToast(error.message, true); }
    }
    render();
    if (!projects.length) setProjectDialogStatus('첫 프로젝트를 만들거나 초대 코드로 참여하세요.');
  } catch (error) {
    if (error.status === 401 || error.status === 503 || error.status === 500) {
      window.location.replace('/login.html');
      return;
    }
    showToast(error.message, true);
  }
}

function homeView() {
  const displayName = currentUser?.displayName || '팀원';
  return `<section class="page-heading"><div><p class="eyebrow">MY WORKSPACE</p><h1>좋은 하루예요, ${escapeHtml(displayName)}님</h1><p>오늘 할 일과 팀의 흐름을 한눈에 확인해 보세요.</p></div><div class="heading-actions"><button class="button secondary" data-go="records"><span class="button-icon">＋</span>기록 가져오기</button></div></section>
    <section class="home-intro"><div class="home-intro-copy"><p class="eyebrow">YOUR PROJECT, IN SYNC</p><h2>흩어진 대화는 잇고,<br>못다 한 말은 전하다.</h2><p>사이:다가 오늘의 협업 흐름을 정리해 드릴게요.</p></div><div class="intro-mascot">${mascotImage('wave', 'home-mascot')}<span class="intro-date">11월 28일 토요일</span></div></section>
    <div class="home-grid"><section><div class="section-heading"><h2>오늘과 다가오는 업무</h2><button class="text-button" data-go="tasks">모두 보기 →</button></div><div class="task-list">${tasks.slice(0,4).map(taskRow).join('') || '<p class="empty-state">선택한 프로젝트에 업무가 없습니다.</p>'}</div></section>
      <div class="side-stack"><section class="calendar-panel"><div class="section-heading"><h2>다가오는 마감</h2><span class="tag lime">실제 업무</span></div><div class="activity-list">${tasks.slice(0,3).map(t=>`<div class="activity-item"><span class="activity-mark">◷</span><div class="activity-copy"><strong>${escapeHtml(t.title)}</strong><small>${seoulTime(t.dueAt)} · ${escapeHtml(t.assigneeName||'담당자 미지정')}</small></div></div>`).join('') || '<p>예정된 업무가 없습니다.</p>'}</div></section>
      <section class="activity-panel"><div class="section-heading"><h2>팀 소식</h2><button class="text-button" data-go="dashboard">대시보드 →</button></div><div class="activity-list">${recordItems.slice(0,2).map(r=>`<div class="activity-item"><span class="activity-mark">↗</span><div class="activity-copy"><strong>${escapeHtml(r.original_name)}</strong><small>협업 기록 · 분석 대기</small></div></div>`).join('') || '<p>새 협업 기록이 없습니다.</p>'}</div></section></div></div>
    <section class="quick-actions" aria-label="빠른 이동"><button class="quick-action" data-go="dashboard"><span class="quick-icon">▦</span><span><strong>프로젝트 대시보드</strong><small>팀의 진행 상황 살펴보기</small></span></button><button class="quick-action" data-go="assistant"><span class="quick-icon">✳</span><span><strong>내 AI 도우미</strong><small>업무와 기록에 대해 질문하기</small></span></button><button class="quick-action" data-go="assistant" data-mode="letter"><span class="quick-icon">♡</span><span><strong>마음의 편지</strong><small>내 AI 도우미에서 편지 모드 열기</small></span></button></section>`;
}

function seoulTime(value) {
  return value ? new Date(value).toLocaleString('ko-KR',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}) : '시각 정보 없음';
}

function compactDuration(seconds) {
  const value=Math.abs(Number(seconds)||0);
  const days=Math.floor(value/86400),hours=Math.floor(value%86400/3600),minutes=Math.floor(value%3600/60);
  return [days?`${days}일`:'',hours?`${hours}시간`:'',`${minutes}분`].filter(Boolean).join(' ');
}

function dashboardSubmissionLabel(task) {
  if(task.submission_state==='submitted')return `제출 완료 · ${seoulTime(task.latest_submission_at)}`;
  if(task.submission_state==='late_submitted')return `지각 제출 · ${seoulTime(task.latest_submission_at)}`;
  const remaining=Number(task.seconds_to_due||0)-Math.floor((Date.now()-dashboardFetchedAt)/1000);
  if(task.submission_state==='overdue'||remaining<0)return `미제출 · 마감 초과 ${compactDuration(remaining)}`;
  if(task.submission_state==='deadline_soon')return `미제출 · 마감까지 ${compactDuration(remaining)}`;
  return `미제출 · 마감 ${seoulTime(task.due_at)}`;
}

function dashboardTaskRow(task) {
  const stateClass=task.submission_state==='overdue'||task.submission_state==='late_submitted'?'amber':task.submission_state==='submitted'?'green':'lime';
  return `<article class="dashboard-task-row"><div><strong>${escapeHtml(task.title)}</strong><small>${escapeHtml(task.assignee_name||'담당 미지정')} · 업무 ${escapeHtml(taskStatusLabel[task.status]||task.status)}</small></div><div><span class="tag ${stateClass}">${escapeHtml(dashboardSubmissionLabel(task))}</span><small>마감 ${seoulTime(task.due_at)}</small></div></article>`;
}

function dashboardNotification(item) {
  const labels={task_assigned:'새 업무',task_updated:'업무 변경',deadline_soon:'마감 임박',overdue:'마감 초과',submission:'제출',late_submission:'지각 제출',new_letter:'마음의 편지'};
  return `<article class="dashboard-notification ${item.read_at?'':'is-unread'}"><span class="notification-kind">${labels[item.event_type]||'알림'}</span><div><strong>${escapeHtml(item.title)}</strong><p>${escapeHtml(item.body||'')}</p><small>${seoulTime(item.created_at)}</small></div>${item.read_at?'':'<button class="text-button" data-notification-read="'+item.id+'">읽음</button>'}</article>`;
}

function dashboardMember(member) {
  const number=value=>Number(value||0),evidence=[];
  (member.taskEvidence||[]).forEach(item=>evidence.push(`업무: ${item.title} · ${taskStatusLabel[item.status]||item.status}`));
  (member.submissionEvidence||[]).forEach(item=>evidence.push(`제출: ${item.title} · ${item.evidence}${item.is_late?' · 지각':''} · ${seoulTime(item.submitted_at)}`));
  (member.decisionEvidence||[]).forEach(item=>evidence.push(`결정 승인: ${item.title} · ${seoulTime(item.reviewed_at)}`));
  return `<article class="member-evidence-card"><div class="member-evidence-heading"><span class="mini-avatar">${escapeHtml(member.display_name.slice(0,1))}</span><div><strong>${escapeHtml(member.display_name)}</strong><small>${escapeHtml(member.role)} · ${member.evidenceState==='observed'?'확인 가능한 활동 기록 있음':'기록 부족 · 평가 불가'}</small></div></div><div class="member-evidence-metrics"><span>담당 업무 <b>${number(member.tasks_assigned)}</b></span><span>완료 업무 <b>${number(member.tasks_completed)}</b></span><span>제출 이력 <b>${number(member.submissions)}</b></span><span>지각 제출 <b>${number(member.late_submissions)}</b></span><span>결정 승인 <b>${number(member.decision_approvals)}</b></span></div><details><summary>활동 근거 ${evidence.length}건 보기</summary>${evidence.length?`<ul>${evidence.slice(0,8).map(item=>`<li>${escapeHtml(item)}</li>`).join('')}</ul>`:'<p>현재 확인 가능한 업무·제출·결정 승인 기록이 없습니다. 참여 부족을 의미하지 않습니다.</p>'}</details></article>`;
}

function dashboardView() {
  const projectName=currentProject?.name||'프로젝트를 선택해 주세요';
  if(!currentProject)return `<section class="page-heading"><div><p class="eyebrow">SHARED PROJECT SPACE</p><h1>프로젝트 대시보드</h1><p>프로젝트를 선택하면 해당 프로젝트의 자료를 표시합니다.</p></div></section><div class="empty-state">프로젝트가 선택되지 않았습니다.</div>`;
  if(dashboardLoading&&!dashboardData)return `<section class="page-heading"><div><p class="eyebrow">SHARED PROJECT SPACE</p><h1>${escapeHtml(projectName)}</h1><p>Neon 프로젝트 현황을 불러오는 중입니다.</p></div></section><div class="panel dashboard-loading">${mascotImage('thinking','dashboard-mascot')}<span>실제 업무·제출·기록을 확인하고 있습니다.</span></div>`;
  if(dashboardError&&!dashboardData)return `<section class="page-heading"><div><p class="eyebrow">SHARED PROJECT SPACE</p><h1>${escapeHtml(projectName)}</h1><p>프로젝트 대시보드</p></div></section><div class="panel dashboard-error"><strong>현황을 불러오지 못했습니다.</strong><p>${escapeHtml(dashboardError)}</p><button class="button secondary" data-dashboard-refresh>다시 시도</button></div>`;
  if(!dashboardData)return `<section class="page-heading"><div><h1>${escapeHtml(projectName)}</h1></div></section><div class="panel">프로젝트 현황 자료가 없습니다.</div>`;
  const s=dashboardData.summary,alertItems=dashboardData.notifications||[],decisions=dashboardData.recentDecisions||[],records=dashboardData.recentRecords||[],myTasks=dashboardData.myTasks||[];
  const cards=[['전체 업무',s.total],['업무 완료',s.completed],['진행 중',s.in_progress],['제출 완료',s.submitted],['미제출',s.not_submitted],['마감 임박 · 24시간',s.deadline_soon],['마감 초과 · 미제출',s.overdue],['최근 제출 중 지각',s.late_submitted]];
  const tasksToShow=(dashboardData.tasks||[]).filter(task=>task.submission_state!=='submitted').slice(0,8);
  return `<section class="page-heading"><div><p class="eyebrow">SHARED PROJECT SPACE · NEON DATA</p><h1>${escapeHtml(projectName)}</h1><p>업무 진행과 결과물 제출을 분리해 확인합니다. 기준 시각 ${seoulTime(dashboardData.serverNow)} · 접속 시 갱신</p></div><div class="heading-actions"><button class="button secondary" data-dashboard-refresh>현황 새로고침</button><button class="button secondary" data-go="records"><span class="button-icon">＋</span>기록 가져오기</button><button class="button" data-go="tasks">업무 보기</button></div></section>
    <div class="metrics-grid dashboard-metrics">${cards.map(([label,value])=>`<div class="metric"><span>${label}</span><strong>${Number(value||0)}</strong><small>개</small></div>`).join('')}</div>
    <div class="dashboard-columns"><section class="panel"><div class="section-heading"><div><h2>마감과 제출 현황</h2><p class="dashboard-caption">제출 여부와 업무 진행 상태는 독립된 값입니다.</p></div><span class="tag">업무 ${s.total}개</span></div><div class="dashboard-task-list">${tasksToShow.length?tasksToShow.map(dashboardTaskRow).join(''):'<p class="dashboard-empty">미제출 또는 지연 제출 업무가 없습니다.</p>'}</div></section>
      <section class="panel"><div class="section-heading"><div><h2>내 담당 업무</h2><p class="dashboard-caption">현재 프로젝트에서 로그인한 계정에 배정된 업무</p></div></div><div class="dashboard-task-list">${myTasks.length?myTasks.map(dashboardTaskRow).join(''):'<p class="dashboard-empty">내게 배정된 업무가 없습니다.</p>'}</div></section></div>
    <div class="dashboard-columns"><section class="panel"><div class="section-heading"><div><h2>프로젝트 알림</h2><p class="dashboard-caption">읽지 않은 알림 ${dashboardData.unreadNotificationCount}개 · 실시간 푸시가 아니며 현황 조회 시 갱신됩니다.</p></div><span class="tag lime">${alertItems.length}개 표시</span></div><div class="dashboard-notification-list">${alertItems.length?alertItems.map(dashboardNotification).join(''):'<p class="dashboard-empty">표시할 알림이 없습니다.</p>'}</div></section>
      <section class="panel"><div class="section-heading"><div><h2>최근 확정된 결정</h2><p class="dashboard-caption">검토자가 승인한 기록 분석 항목만 표시합니다.</p></div><button class="text-button" data-go="records">기록 분석 →</button></div><div class="dashboard-decision-list">${decisions.length?decisions.map(item=>`<article><strong>${escapeHtml(item.title)}</strong><p>${escapeHtml(item.details||'')}</p><small>${escapeHtml(item.original_name)} · 승인 ${escapeHtml(item.reviewer_name||'확인자 정보 없음')} · ${seoulTime(item.reviewed_at)}</small></article>`).join(''):'<p class="dashboard-empty">승인된 결정 기록이 없습니다.</p>'}</div></section></div>
    <section class="panel dashboard-records"><div class="section-heading"><div><h2>최근 협업 기록</h2><p class="dashboard-caption">저장 파일과 분석 초안을 구분해 표시합니다.</p></div><button class="text-button" data-go="records">기록 보기 →</button></div><div class="dashboard-record-list">${records.length?records.map(item=>`<article><span class="tag ${item.source_kind==='analysis_draft'?'green':'amber'}">${item.source_kind==='analysis_draft'?'분석 초안':'저장 파일'} · ${escapeHtml(item.status)}</span><strong>${escapeHtml(item.original_name)}</strong><small>${seoulTime(item.created_at)}</small></article>`).join(''):'<p class="dashboard-empty">업로드 또는 분석된 협업 기록이 없습니다.</p>'}</div></section>
    <section class="panel dashboard-participation"><div class="section-heading"><div><h2>팀 참여 기록</h2><p class="dashboard-caption">점수나 순위 없이 실제 업무·제출·결정 승인 이력을 항목별로 보여줍니다. 기록 부족은 참여 부족을 의미하지 않습니다.</p></div></div><div class="member-evidence-grid">${dashboardData.members.length?dashboardData.members.map(dashboardMember).join(''):'<p class="dashboard-empty">표시할 팀원이 없습니다.</p>'}</div><div class="speaker-activity"><h3>업로드된 기록에서 확인된 화자 활동</h3><p>화자명과 계정의 동일성을 검증할 수 없어 개인별 업무 지표에 합산하지 않습니다. 업로드되지 않은 카카오톡 대화는 반영할 수 없습니다.</p>${dashboardData.recordSpeakerActivity.length?dashboardData.recordSpeakerActivity.map(speaker=>`<article><strong>${escapeHtml(speaker.speaker)}</strong><span>기록 내 메시지 ${speaker.message_count}개</span><small>최근 ${seoulTime(speaker.last_seen)} · ${speaker.evidence.map(item=>escapeHtml(item.recordName)).join(', ')}</small></article>`).join(''):'<p class="dashboard-empty">화자와 시각을 추출할 수 있는 저장형 대화 기록이 없습니다. 기록 부족 · 평가 불가</p>'}</div></section>`;
}
function tasksView() {
  const filteredTasks = currentFilter === '전체' ? tasks : tasks.filter((task) => taskStatusLabel[task.status] === currentFilter);
  const canManage = ['owner','admin'].includes(currentProject?.role);
  return `<section class="page-heading"><div><p class="eyebrow">TASKS & DELIVERABLES</p><h1>업무와 제출</h1><p>업무 진행 상태와 파일 제출 상태는 별도로 관리됩니다.</p></div></section>
    ${canManage ? `<form id="create-task-form" class="panel task-create-form"><h2>프로젝트 업무 만들기</h2><label>업무명<input name="title" maxlength="160" required></label><label>설명<textarea name="description" maxlength="5000" rows="2"></textarea></label><label>수행 조건<textarea name="requirements" maxlength="5000" rows="2"></textarea></label><label>담당자<select name="assigneeId"><option value="">미지정</option>${projectMembers.map(m=>`<option value="${m.id}">${escapeHtml(m.displayName)} (${escapeHtml(m.role)})</option>`).join('')}</select></label><label>마감일<input type="datetime-local" name="dueAt" required></label><button class="button" type="submit">업무 생성</button></form>` : ''}
    <div class="toolbar-row"><div class="filter-tabs" role="group" aria-label="업무 필터">${['전체', '진행 중', '시작 전', '완료', '보류'].map((filter) => `<button class="filter-tab ${currentFilter === filter ? 'is-active' : ''}" data-filter="${filter}">${filter}</button>`).join('')}</div><span class="tag">업무 ${filteredTasks.length}개</span></div>
    <div class="task-detail-list">${filteredTasks.length ? filteredTasks.map(taskDetail).join('') : `<div class="empty-state">${mascotImage('sleeping', 'empty-mascot')}<span>이 프로젝트에 업무가 없습니다.</span></div>`}</div>`;
}

async function loadAssistantConversation(projectId=currentProject?.id,force=true) {
  if(!projectId||currentMode!=='chat')return;
  if(!force&&assistantLoadedProjectId===projectId)return;
  assistantLoading=true;render();
  try{
    const data=await apiRequest(`/api/assistant/projects/${projectId}/conversation`);
    if(currentProject?.id!==projectId||currentMode!=='chat')return;
    assistantConversationId=data.conversationId;assistantMessages=data.messages;assistantLoadedProjectId=projectId;
  }catch(error){if(currentProject?.id===projectId)showToast(error.message,true);}
  finally{assistantLoading=false;if(currentProject?.id===projectId&&currentMode==='chat')render();}
}

function clearLetterDraft(){letterOriginal='';letterDraft='';letterModeNote='';activeLetter=null;letterRequestKey=null;letterSending=false;}

async function loadLetterData(projectId=currentProject?.id){
  if(!projectId||currentMode!=='letter')return;
  try{
    const [recipients,inbox]=await Promise.all([
      apiRequest(`/api/letters/projects/${projectId}/recipients`),
      apiRequest(`/api/letters/projects/${projectId}/inbox`)
    ]);
    if(currentProject?.id!==projectId||currentMode!=='letter')return;
    letterRecipients=recipients.recipients;letterInbox=inbox.messages;render();
  }catch(error){if(currentProject?.id===projectId)showToast(error.message,true);}
}

async function openPrivateLetter(id){
  try{const result=await apiRequest(`/api/letters/projects/${currentProject.id}/inbox/${id}/read`,{method:'PATCH',body:JSON.stringify({})});activeLetter=result.message;await loadLetterData(currentProject.id);activeLetter=result.message;render();}
  catch(error){showToast(error.message,true);}
}

async function sendPrivateLetter(){
  if(letterSending)return;
  const input=document.querySelector('#letter-original');if(input)letterOriginal=input.value;
  const finalArea=document.querySelector('#letter-final');if(finalArea)letterDraft=finalArea.value;
  const target=document.querySelector('#letter-recipient')?.value;
  if(!letterDraft.trim()){showToast('Mock 정리 후 전달문을 확인하고 수정해 주세요.',true);return;}
  if(!target){showToast('프로젝트의 수신자를 선택해 주세요.',true);return;}
  const recipients=target==='__team__'?letterRecipients.map(r=>r.id):[target];
  if(!recipients.length){showToast('전달할 프로젝트 멤버가 없습니다.',true);return;}
  const names=target==='__team__'?'프로젝트 팀원 전체':letterRecipients.find(r=>r.id===target)?.displayName||'선택한 프로젝트 멤버';
  if(!window.confirm(`다음 최종 문안을 ${names}에게 앱 내부 편지함으로 전달합니다. 발신자는 수신자에게 익명으로 표시되며, 운영상 내부 DB에는 계정 식별 정보가 기록됩니다. 원문은 전송되지 않습니다.\n\n${letterDraft}\n\n전달하시겠습니까?`))return;
  letterSending=true;letterRequestKey=letterRequestKey||crypto.randomUUID();
  try{
    const result=await apiRequest(`/api/letters/projects/${currentProject.id}/send`,{method:'POST',body:JSON.stringify({body:letterDraft,recipientIds:recipients,approvalConfirmed:true,requestKey:letterRequestKey})});
    letterModeNote=result.duplicate?'이미 전송된 요청입니다. 중복 전달하지 않았습니다.':`전달 완료 · ${result.deliveredCount}명 · ${seoulTime(new Date())}`;
    clearLetterDraft();letterModeNote=result.duplicate?'전달 요청이 이미 처리되어 중복 전송하지 않았습니다.':`전달 성공 · ${result.deliveredCount}명에게 앱 내부 메시지함으로 전달했습니다.`;
    await loadLetterData(currentProject.id);showToast(letterModeNote);
  }catch(error){letterSending=false;letterModeNote=`전달 실패: ${error.message}`;render();showToast(error.message,true);}
}

async function sendProjectQuestion(question) {
  const normalized=String(question||'').trim();const projectId=currentProject?.id;
  if(!projectId){showToast('먼저 프로젝트를 선택해 주세요.',true);return false;}
  if(!normalized)return false;
  assistantSending=true;const submit=document.querySelector('#chat-form button[type="submit"]');if(submit)submit.disabled=true;document.querySelectorAll('[data-chat-question]').forEach(element=>{element.disabled=true;});
  try{
    const response=await apiRequest(`/api/assistant/projects/${projectId}/chat`,{method:'POST',body:JSON.stringify({question:normalized})});
    if(currentProject?.id!==projectId)return true;
    if(response.saved){assistantConversationId=response.conversationId;await loadAssistantConversation(projectId,true);}
    else showToast(response.answer,true);
    document.querySelector('#chat-messages')?.lastElementChild?.scrollIntoView({behavior:'smooth',block:'end'});
    return true;
  }catch(error){showToast(error.message,true);return false;}
  finally{assistantSending=false;const chatEnabled=Boolean(currentProject&&currentView==='assistant'&&currentMode==='chat');const button=document.querySelector('#chat-form button[type="submit"]');const textarea=document.querySelector('#chat-form textarea[name="question"]');if(button)button.disabled=!chatEnabled;if(textarea)textarea.disabled=!chatEnabled;document.querySelectorAll('[data-chat-question]').forEach(element=>{element.disabled=!chatEnabled;});}
}

function analysisItemView(item, draft) {
  const canReview = ['owner','admin'].includes(currentProject?.role);
  const dueValue = item.due_at ? new Date(new Date(item.due_at).getTime()-new Date(item.due_at).getTimezoneOffset()*60000).toISOString().slice(0,16) : '';
  const category = {discussion:'논의',issue:'쟁점',decision:'결정',unresolved:'미결정',task:'업무 후보',next_step:'다음 단계'}[item.category] || item.category;
  const confidenceLabel = {high:'높음',medium:'보통',low:'낮음'}[item.confidence] || '낮음';
  return `<article class="analysis-item"><header><span class="tag">${escapeHtml(category)}</span><span class="tag ${item.uncertainty?'amber':'green'}">${item.uncertainty?'불확실 · 확인 필요':`규칙 신뢰도 ${confidenceLabel}`}</span><span class="tag amber">${escapeHtml(item.status==='proposed'?'검토 대기':item.status==='approved'?'승인':'거절')}</span></header>
    <form class="analysis-edit-form" data-analysis-edit data-draft-id="${draft.id}" data-item-id="${item.id}"><label>항목<input name="title" maxlength="180" value="${escapeHtml(item.title)}"></label><label>내용<textarea name="details" maxlength="3000" rows="2">${escapeHtml(item.details||'')}</textarea></label>
    ${item.category==='task'?`<label>담당자<select name="assigneeId"><option value="">미지정</option>${projectMembers.map(m=>`<option value="${m.id}" ${item.assignee_id===m.id?'selected':''}>${escapeHtml(m.displayName)}</option>`).join('')}</select></label><label>마감일<input type="datetime-local" name="dueAt" value="${dueValue}"></label><label>수행 조건<textarea name="requirements" maxlength="5000">${escapeHtml(item.requirements||'')}</textarea></label>`:''}
    <label>참고사항<textarea name="notes" maxlength="3000">${escapeHtml(item.notes||'')}</textarea></label><label>다음 단계<textarea name="nextStep" maxlength="1000">${escapeHtml(item.next_step||'')}</textarea></label><button class="button secondary" type="submit" ${item.status!=='proposed'?'disabled':''}>수정 저장</button></form>
    <div class="analysis-evidence"><strong>원문 근거</strong>${(item.evidence||[]).map(e=>`<blockquote>줄 ${e.lineNumber}: ${escapeHtml(e.excerpt)}</blockquote>`).join('')||'<p>저장된 근거가 없습니다.</p>'}</div>${item.uncertainty?`<p class="upload-footnote">확인 필요: ${escapeHtml(item.uncertainty)}</p>`:''}
    ${item.category==='task'&&['proposed','approved'].includes(item.status)?`<div class="analysis-review"><button class="button" data-compare-task="${item.id}" data-draft-id="${draft.id}">${item.status==='approved'?'이미 반영된 업무 확인':'기존 업무와 비교'}</button></div>`:''}
    ${canReview&&item.status==='proposed'&&item.category!=='task'?`<div class="analysis-review"><button class="button" data-review="approve" data-draft-id="${draft.id}" data-item-id="${item.id}">승인</button><button class="button secondary" data-review="reject" data-draft-id="${draft.id}" data-item-id="${item.id}">거절</button></div>`:''}</article>`;
}
function taskComparisonView(review,draft) {
  const item=review.item;const canManage=['owner','admin'].includes(currentProject?.role);
  const matches=review.comparison?.candidates||review.candidate_matches||[];
  const dueValue=item.due_at?new Date(new Date(item.due_at).getTime()-new Date(item.due_at).getTimezoneOffset()*60000).toISOString().slice(0,16):'';
  if(review.alreadyApplied||review.status==='already_applied')return `<article class="task-review-card"><span class="tag green">STEP 4에서 이미 업무에 반영됨</span><p>${escapeHtml(item.title)} · 중복 생성 방지</p></article>`;
  if(review.status==='applied'||review.status==='ignored')return `<article class="task-review-card"><span class="tag green">${review.status==='ignored'?'무시됨':'승인 반영됨'}</span><p>${escapeHtml(item.title)} · 선택 ${escapeHtml(review.selected_action||'')} · 검토 ${new Date(review.reviewed_at).toLocaleString('ko-KR')}</p>${review.before_snapshot?`<div class="task-change-log"><strong>변경 전</strong><pre>${escapeHtml(JSON.stringify(review.before_snapshot,null,2))}</pre><strong>변경 후</strong><pre>${escapeHtml(JSON.stringify(review.after_snapshot,null,2))}</pre></div>`:''}</article>`;
  const closeMatches=matches.filter(match=>match.possibleDuplicate);
  const changeSummary=review.comparison?.changes;
  const changedFieldMarkup=changeSummary?`<div class="task-change-summary"><strong>감지한 변경 가능성</strong><ul>${changeSummary.assignee?.changed?`<li>담당자: ${escapeHtml(changeSummary.assignee.from||'미지정')} → ${escapeHtml(changeSummary.assignee.to||'미지정')}</li>`:''}${changeSummary.dueDate?.changed?`<li>마감일: ${escapeHtml(changeSummary.dueDate.from?new Date(changeSummary.dueDate.from).toLocaleString('ko-KR'):'미정')} → ${escapeHtml(changeSummary.dueDate.to?new Date(changeSummary.dueDate.to).toLocaleString('ko-KR'):'미정')}</li>`:''}${changeSummary.content?.possibleChange?'<li>업무 설명 또는 수행 조건이 달라졌을 수 있습니다.</li>':''}</ul></div>`:'';
  const candidateColumns=matches.map((match,index)=>`<label class="task-compare-columns ${index===0?'is-best':''}"><span class="task-compare-choice"><input type="radio" name="targetTaskId-${item.id}" form="task-review-${item.id}" value="${match.taskId}" ${match.possibleDuplicate&&matches.find((candidate)=>candidate.possibleDuplicate)?.taskId===match.taskId?'checked':''} ${match.possibleDuplicate?'':'disabled'}><b>기존 업무 ${index===0?'· 가장 유사':''}</b><small>유사도 참고 ${Math.round(match.score*100)}%${match.possibleDuplicate?' · 중복 가능성':' · 근거 약함'}</small></span><span class="task-compare-side"><strong>새 후보 정보</strong><span>${escapeHtml(item.details||'설명 없음')}</span><small>담당 ${escapeHtml(item.assignee_display_name||item.assignee_name||'미지정')} · 마감 ${item.due_at?new Date(item.due_at).toLocaleString('ko-KR'):'미정'}</small></span><span class="task-compare-side"><strong>${escapeHtml(match.title)}</strong><span>${escapeHtml(match.description||'설명 없음')}<br><small>수행 조건: ${escapeHtml(match.requirements||'없음')}</small></span><small>담당 ${escapeHtml(match.assigneeName||'미지정')} · 마감 ${match.dueAt?new Date(match.dueAt).toLocaleString('ko-KR'):'미정'}</small><small>${(match.reasons||[]).map(escapeHtml).join(' ')}</small></span></label>`).join('');
  const logDetails=(item.evidence||[]).map(e=>`줄 ${e.lineNumber}: ${e.excerpt}`).join('\n');
  return `<article class="task-review-card"><header><strong>${escapeHtml(item.title)}</strong><span class="tag ${review.comparison?.uncertain?'amber':'green'}">${review.comparison?.uncertain?'판단 불확실 · 승인 전 직접 확인':'규칙 비교 제안'}</span><span class="tag">${review.comparison?.type==='possible_duplicate'?'중복 가능성 있음':'신규 후보 가능성'}</span></header><p class="upload-footnote">${escapeHtml(review.comparison?.mockNotice||'저장된 Mock 비교 결과입니다.')} 담당자·마감일·설명 및 원문 근거를 함께 비교합니다.</p>
    <div class="analysis-evidence"><strong>원문 근거</strong><blockquote>${escapeHtml(logDetails||item.details||'근거 없음')}</blockquote></div>${review.assigneeNeedsConfirmation?'<p class="upload-footnote">발화자 이름과 프로젝트 멤버가 명확히 매칭되지 않았습니다. 담당자는 직접 선택해 주세요.</p>':''}
    ${changedFieldMarkup}${matches.length?`<div class="task-match-list">${candidateColumns}</div>`:'<p>비교할 기존 업무가 없습니다. 신규 업무 후보로 검토할 수 있습니다.</p>'}
    ${canManage?`<form class="task-review-form" id="task-review-${item.id}" data-task-review-form data-draft-id="${draft.id}" data-item-id="${item.id}"><label>반영 방식<select name="action"><option value="create">신규 업무 생성</option><option value="update" ${closeMatches.length?'':'disabled'}>선택한 기존 업무 수정</option><option value="ignore">무시</option></select></label><div class="task-proposed-fields"><label>업무명<input name="title" maxlength="160" value="${escapeHtml(item.title==='새 업무 후보'?'':item.title)}" placeholder="업무명을 입력하세요"></label><label>설명<textarea name="description" maxlength="5000" rows="2">${escapeHtml(item.details||'')}</textarea></label><label>수행 조건<textarea name="requirements" maxlength="5000" rows="2">${escapeHtml(item.requirements||'')}</textarea></label><label>담당자<select name="assigneeId"><option value="">미지정 / 변경 안 함</option>${projectMembers.map(m=>`<option value="${m.id}" ${item.assignee_id===m.id?'selected':''}>${escapeHtml(m.displayName)}</option>`).join('')}</select></label><label>마감일<input type="datetime-local" name="dueAt" value="${dueValue}"></label></div><fieldset><legend>기존 업무 수정 시 반영할 필드</legend>${[['title','업무명'],['description','설명'],['requirements','수행 조건'],['assigneeId','담당자'],['dueAt','마감일']].map(([value,label])=>`<label><input type="checkbox" name="fields" value="${value}" ${['description','requirements'].includes(value)?'checked':''}> ${label}</label>`).join('')}</fieldset><button class="button" type="submit">내 선택 승인 및 반영</button></form>`:`<p>승인 또는 변경 반영은 프로젝트 관리자만 할 수 있습니다.</p>`}</article>`;
}
function historyDiffView(diff) {
  if(!diff)return '';
  if(!diff.previousDraft)return `<section class="task-comparison-results"><p>${escapeHtml(diff.notice)}</p></section>`;
  const labels={new:'새 항목',changed:'변경 가능성',similar:'유사'};
  return `<section class="task-comparison-results"><div class="section-heading"><h2>이전 기록과 비교</h2><span class="tag amber">${escapeHtml(diff.previousDraft.original_name)} 기준</span></div><p class="upload-footnote">${escapeHtml(diff.notice)}${diff.duplicateMessageCount?` 중복 메시지 ${diff.duplicateMessageCount}개는 제외했습니다.`:''}</p>${diff.changes.map(change=>`<article class="task-review-card"><header><strong>${escapeHtml(change.title)}</strong><span class="tag ${change.uncertain?'amber':'green'}">${change.uncertain?'불확실 · 확인 필요':labels[change.classification]}</span><span class="tag">${escapeHtml(change.category)}</span></header><div class="task-compare-columns history"><span class="task-compare-side"><strong>이전 기록</strong><span>${escapeHtml(change.previous?.details||'해당 유형의 이전 항목 없음')}</span>${change.previous?`<small>유사도 참고 ${Math.round(change.previous.score*100)}%</small>`:''}</span><span class="task-compare-side"><strong>새 기록</strong><span>${escapeHtml(change.details||'내용 없음')}</span></span></div>${change.fields?`<ul>${change.fields.assigneeChanged?'<li>담당자 변경 가능성</li>':''}${change.fields.dueDateChanged?'<li>마감일 변경 가능성</li>':''}${change.fields.contentChanged?'<li>내용 또는 수행 조건 변경 가능성</li>':''}</ul>`:''}${change.uncertainty?`<p class="upload-footnote">${escapeHtml(change.uncertainty)}</p>`:''}</article>`).join('')}</section>`;
}
function recordsView() {
  const draftCards=analysisDrafts.map(d=>`<button type="button" class="analysis-draft-button ${activeAnalysisDraft?.id===d.id?'is-active':''}" data-analysis-draft="${d.id}"><strong>${escapeHtml(d.original_name)}</strong><small>${d.source_kind==='kakao'?'카카오톡':'회의록'} · ${new Date(d.created_at).toLocaleString('ko-KR')} · ${d.item_count}개 항목${d.duplicate_message_count?` · 중복 메시지 ${d.duplicate_message_count}개 제외`:''} · ${escapeHtml(d.mode_label)}</small></button>`).join('');
  return `<section class="page-heading"><div><p class="eyebrow">COLLABORATION RECORDS</p><h1>협업 기록 분석</h1><p>브라우저에서 읽은 TXT/MD 내용을 Mock 규칙 분석으로 검토합니다.</p></div></section>
    <div class="records-grid"><section class="upload-panel"><div class="section-heading"><h2>기록 미리보기 및 분석</h2><span class="tag amber">TXT/MD · 최대 2MB</span></div><p class="upload-footnote">파일 원문은 브라우저에서 읽고 요청 중에만 서버로 전달됩니다. Storage에는 저장하지 않습니다. Neon에는 분석 결과와 근거 문장만 저장합니다.</p><div class="drop-zone"><span class="upload-symbol-large" aria-hidden="true">↑</span><strong>카카오톡 TXT 또는 회의록 TXT/MD 선택</strong><label class="button secondary" for="record-file">파일 선택</label><input class="file-input" id="record-file" type="file" accept=".txt,.md,text/plain,text/markdown"></div><textarea id="record-preview" class="record-preview" rows="8" readonly placeholder="선택한 파일 내용 미리보기"></textarea><p class="upload-status" id="upload-status" role="status">실제 AI나 외부 API는 호출하지 않습니다.</p><form id="record-analyze-form"><button class="button" id="record-analyze" type="submit" disabled style="width:100%">Mock 분석 실행</button></form>
    <h3>이 프로젝트의 분석 초안</h3><div class="analysis-draft-list">${draftCards||'<p>아직 분석 초안이 없습니다.</p>'}</div>
    ${activeAnalysisDraft?`<section class="analysis-results"><div class="section-heading"><h2>${escapeHtml(activeAnalysisDraft.original_name)}</h2><div class="heading-actions"><span class="tag amber">${escapeHtml(activeAnalysisDraft.mode_label)} · ${activeAnalysisDraft.status==='reviewed'?'검토 완료':'검토 중'}</span><button class="button secondary" data-draft-history="${activeAnalysisDraft.id}">이전 기록과 차이 보기</button></div></div><p class="upload-footnote">테스트용 규칙 기반 Mock 결과이며 AI 생성 결과가 아닙니다. 추출 오류와 불확실성을 확인한 뒤 검토해 주세요.${activeAnalysisDraft.duplicate_message_count?` 이전 기록과 겹치는 메시지 ${activeAnalysisDraft.duplicate_message_count}개는 이번 분석에서 제외했습니다.`:''}</p>${activeAnalysisDraft.items.map(item=>analysisItemView(item,activeAnalysisDraft)).join('')||'<p>추출된 항목이 없습니다.</p>'}${historyDiffView(recordHistoryDiff)}${taskComparisons.length?`<section class="task-comparison-results"><div class="section-heading"><h2>기존 업무와 비교</h2><span class="tag amber">Mock 규칙 제안 · 자동 반영 안 함</span></div>${taskComparisons.map(review=>taskComparisonView(review,activeAnalysisDraft)).join('')}</section>`:''}</section>`:''}
    <div class="record-list"><h3>STEP 3 저장 파일</h3>${recordItems.map(r=>`<div class="activity-item"><span class="tag amber">${escapeHtml(r.retention_state||r.status)}</span><div class="activity-copy"><strong>${escapeHtml(r.original_name)}</strong><small>${new Date(r.created_at).toLocaleString('ko-KR')}</small></div></div>`).join('')||'<p>저장형 업로드 파일이 없습니다.</p>'}</div></section>
    <aside class="panel"><div class="analysis-intro">${mascotImage('thinking', 'analysis-mascot')}<div><div class="section-heading"><h2>비용 안전 모드</h2></div><p>STEP 4 Mock만 활성화되어 있습니다.</p></div></div><ul class="checklist"><li><span class="checkmark">01</span><span>주요 논의·쟁점·결정·미결정</span></li><li><span class="checkmark">02</span><span>업무 후보·담당자·마감·수행 조건</span></li><li><span class="checkmark">03</span><span>항목별 원문 근거와 불확실성</span></li><li><span class="checkmark">04</span><span>관리자 승인 후에만 업무 반영</span></li></ul><p class="upload-footnote">OpenAI 호출 없음 · 저장소 업로드 없음 · 개인 챗봇 및 편지 데이터와 분리</p></aside></div>`;
}

function assistantView() {
  const letterMode = currentMode === 'letter';
  const examples = [
    '우리 팀의 업무 목록을 보여줘', '내 업무는 뭐야?', '아직 제출하지 않은 업무가 있어?',
    '앞으로 7일 안에 마감하는 업무는?', '최근 확정된 결정 사항은?',
    '아직 해결되지 않은 쟁점은?', '최근 분석된 회의 기록은?',
    ...(tasks[0]?.title ? [`${tasks[0].title} 업무의 제출 현황은?`] : [])
  ];
  const messageContent = letterMode
    ? `<div class="letter-banner"><span aria-hidden="true">♡</span><span><strong>마음의 편지 · 비공개 모드</strong>상담 원문은 브라우저 메모리에만 있으며 프로젝트 조회나 일반 채팅 기록으로 보내지 않습니다. 화면을 떠나면 임시 원문과 초안을 지웁니다.</span></div><div class="letter-workspace"><section class="letter-compose"><label for="letter-original">전하고 싶은 마음 · 나만 볼 수 있어요</label><textarea id="letter-original" maxlength="4000" placeholder="고민이나 전하고 싶은 말을 편하게 적어 주세요.">${escapeHtml(letterOriginal)}</textarea><div class="letter-actions"><button class="button secondary" type="button" data-letter-action="clear">초안 지우기</button><button class="button" type="button" data-letter-action="polish">Mock 문장 정리</button></div><p class="upload-footnote">규칙 기반 Mock입니다. 일부 문장 표현을 다듬으며 의미가 달라지지 않았는지 직접 확인해 주세요. 원문은 서버로 전송되지 않습니다.</p>${letterDraft?`<div class="letter-derived"><strong>문장 정리 안내</strong><p>${escapeHtml(letterModeNote||'문안을 직접 확인해 주세요.')}</p><label for="letter-final">전달문 · 직접 수정 가능</label><textarea id="letter-final" maxlength="4000">${escapeHtml(letterDraft)}</textarea></div>`:''}<label for="letter-recipient">수신 대상</label><select id="letter-recipient"><option value="">프로젝트 멤버 선택 (교수님은 등록된 계정만)</option>${letterRecipients.map(r=>`<option value="${r.id}">${escapeHtml(r.displayName)} · ${escapeHtml(r.role)}${r.displayName.toLowerCase().includes('교수')?' · 교수님 계정':''}</option>`).join('')}<option value="__team__">프로젝트 팀원 전체</option></select><button class="button lime" type="button" data-letter-action="send" ${!letterDraft||!currentProject?'disabled':''}>내용 확인 후 전달</button><p class="upload-status" role="status">${escapeHtml(letterModeNote&&letterModeNote.startsWith('전달')?letterModeNote:'전달 전 마지막 확인 창이 표시됩니다.')}</p></section><section class="letter-inbox"><div class="section-heading"><h3>받은 마음의 편지</h3><button class="text-button" type="button" data-letter-action="refresh">새로고침</button></div>${activeLetter?`<article class="letter-read"><small>${new Date(activeLetter.created_at).toLocaleString('ko-KR')} · ${activeLetter.anonymous?'익명 전달':'전달'}</small><p>${escapeHtml(activeLetter.body).replace(/\n/g,'<br>')}</p><button class="text-button" type="button" data-letter-action="close-detail">목록으로</button></article>`:letterInbox.length?letterInbox.map(m=>`<button class="letter-inbox-item ${m.read_at?'':'unread'}" type="button" data-letter-id="${m.id}"><strong>${m.read_at?'읽음':'읽지 않음'} · ${m.anonymous?'익명 편지':'마음의 편지'}</strong><small>${new Date(m.created_at).toLocaleString('ko-KR')}</small><span>${escapeHtml(m.body.slice(0,100))}${m.body.length>100?'…':''}</span></button>`).join(''):'<p>이 프로젝트에서 받은 편지가 없습니다.</p>'}</section></div>`
    : `<div class="chat-messages" id="chat-messages">${assistantLoading?'<p class="assistant-empty">프로젝트 대화를 불러오는 중입니다.</p>':!currentProject?'<p class="assistant-empty">프로젝트를 선택하면 해당 프로젝트의 업무와 기록을 질문할 수 있습니다.</p>':assistantMessages.length?assistantMessages.map(message=>`<div class="message-row ${message.role==='user'?'user':''}">${message.role==='assistant'?`<span class="message-avatar">${mascotImage('speech','message-mascot')}</span>`:''}<div class="message-bubble"><div class="assistant-message-content">${escapeHtml(message.content).replace(/\n/g,'<br>')}</div>${message.role==='assistant'?`<small class="assistant-rule-label">규칙 기반 Neon 조회 · OpenAI 미호출${message.ephemeral?' · 저장 안 함':''}</small>${message.sources?.length?`<div class="assistant-sources">자료: ${message.sources.map(source=>escapeHtml(source.label||source.type)).join(' · ')}</div>`:''}`:''}</div></div>`).join(''):'<p class="assistant-empty">아직 이 프로젝트에서 나눈 대화가 없습니다. 예시 질문을 선택하거나 직접 질문해 보세요.</p>'}</div><div class="chat-notice">프로젝트 ${escapeHtml(currentProject?.name||'미선택')}의 Neon 데이터만 조회합니다. 답변은 규칙 기반이며 실제 OpenAI API는 호출하지 않습니다.</div><form class="chat-composer" id="chat-form"><textarea name="question" aria-label="프로젝트에 질문" maxlength="2000" placeholder="프로젝트 업무와 기록을 질문하세요." ${!currentProject||assistantSending?'disabled':''} required></textarea><button class="button" type="submit" ${!currentProject||assistantSending?'disabled':''} aria-label="질문하기">${assistantSending?'…':'↑'}</button></form>`;

  return `<section class="page-heading"><div><p class="eyebrow">YOUR PRIVATE AI</p><h1>${letterMode ? '마음의 편지' : '내 AI 도우미'}</h1><p>${letterMode ? '같은 개인 도우미 안의 비공개 모드입니다.' : '선택한 프로젝트의 Neon 업무와 기록만 읽어 답합니다.'}</p></div><div class="heading-actions"><span class="tag">프로젝트 · ${escapeHtml(currentProject?.name||'선택되지 않음')}</span><button class="button ${letterMode ? 'secondary' : ''}" data-mode="${letterMode ? 'chat' : 'letter'}">${letterMode ? '✳ 프로젝트 질문' : '♡ 마음의 편지'}</button></div></section>
    <div class="assistant-layout"><section class="chat-panel"><header class="chat-header"><span class="chat-avatar">${mascotImage('speech', 'chat-mascot')}</span><span class="chat-header-copy"><strong>${escapeHtml(currentUser?.displayName||'나')}의 개인 AI 도우미</strong><small>개인 계정 · ${letterMode ? '마음의 편지 모드' : '프로젝트별 저장 대화'}</small></span><div class="chat-header-actions"><div class="mode-switch" role="group" aria-label="도우미 모드"><button class="mode-button ${!letterMode?'is-active':''}" data-mode="chat">도우미</button><button class="mode-button ${letterMode?'is-active':''}" data-mode="letter">마음의 편지</button></div></div></header>${messageContent}</section>
      <aside class="assistant-aside"><section class="panel"><h3>질문 예시</h3><p>현재 프로젝트에서 실제 저장된 자료만 조회합니다.</p><div class="suggestion-list">${examples.map(example=>`<button class="suggestion" type="button" data-chat-question="${escapeHtml(example)}" ${letterMode||!currentProject?'disabled':''}>${escapeHtml(example)}</button>`).join('')}</div></section><section class="panel"><h3>자료 범위와 개인정보</h3><p>업무·제출·승인된 결정과 쟁점·기록 메타데이터만 읽습니다. 미승인 제안은 확정 사실로 말하지 않습니다.</p><p>마음의 편지 모드는 프로젝트 조회 API 및 프로젝트 대화 저장소와 분리되어 있습니다.</p></section></aside></div>`;
}

function render() {
  const views = { home: homeView, dashboard: dashboardView, tasks: tasksView, records: recordsView, assistant: assistantView };
  pageTitle.textContent = currentView === 'assistant' && currentMode === 'letter' ? '마음의 편지' : labels[currentView];
  appContent.innerHTML = views[currentView]();
  const notificationCount=document.querySelector('#notification-count');
  if(notificationCount){const count=dashboardData?.unreadNotificationCount||0;notificationCount.textContent=count>99?'99+':String(count);notificationCount.hidden=count===0;}
  const letterSendButton = appContent.querySelector('[data-letter-action="send"]');
  if (letterSendButton && letterSending) { letterSendButton.disabled = true; letterSendButton.textContent = '전달 중…'; }
  document.querySelectorAll('[data-view]').forEach((item) => {
    const activeMode = currentView !== 'assistant'
      || (item.dataset.mode ? item.dataset.mode === currentMode : currentMode === 'chat');
    const active = item.dataset.view === currentView && activeMode;
    item.classList.toggle('is-active', active);
  });
}

function closeMobileMenu() {
  sidebar.classList.remove('is-open');
  mobileScrim.hidden = true;
  menuToggle.setAttribute('aria-expanded', 'false');
}

function showToast(message, warning = false) {
  const toast = document.createElement('div');
  toast.className = `toast${warning ? ' warning' : ''}`;
  toast.textContent = message;
  toastRegion.append(toast);
  window.setTimeout(() => toast.remove(), 3200);
}

document.addEventListener('error', (event) => {
  const image = event.target;
  if (!(image instanceof HTMLImageElement)) return;

  const brandFallback = image.parentElement?.querySelector('.brand-fallback');
  if (brandFallback) {
    image.hidden = true;
    brandFallback.hidden = false;
    return;
  }

  const fallback = document.createElement('span');
  fallback.className = 'image-fallback';
  fallback.textContent = image.alt;
  image.replaceWith(fallback);
}, true);

function navigate(view, mode = null) {
  if (currentMode === 'letter' && !(view === 'assistant' && mode === 'letter')) clearLetterDraft();
  currentView = view;
  if (view === 'assistant' && mode) currentMode = mode;
  else if (view === 'assistant' && currentMode === 'letter') currentMode = 'chat';
  render();
  if(view==='assistant'&&currentMode==='chat')loadAssistantConversation(currentProject?.id,false);
  if(view==='assistant'&&currentMode==='letter')loadLetterData(currentProject?.id);
  if(view==='dashboard')loadDashboardData(currentProject?.id);
  closeMobileMenu();
  appContent.focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

document.addEventListener('click', (event) => {
  const projectOption = event.target.closest('[data-project-id]');
  if (projectOption) {
    selectProject(projectOption.dataset.projectId);
    return;
  }

  if (event.target.closest('[data-close-project-dialog]')) {
    projectDialog.close();
    return;
  }

  if (event.target.closest('[data-copy-invite]')) {
    const inviteCode = currentProject?.inviteCode;
    if (inviteCode) navigator.clipboard.writeText(inviteCode)
      .then(() => setProjectDialogStatus('초대 코드를 복사했습니다.', 'success'))
      .catch(() => setProjectDialogStatus(`초대 코드: ${inviteCode}`, ''));
    return;
  }

  const viewButton = event.target.closest('[data-view], [data-go]');
  if (viewButton) {
    const view = viewButton.dataset.view || viewButton.dataset.go;
    navigate(view, viewButton.dataset.mode || null);
    return;
  }

  const modeButton = event.target.closest('[data-mode]');
  if (modeButton) {
    if (currentMode === 'letter' && modeButton.dataset.mode !== 'letter') clearLetterDraft();
    currentMode = modeButton.dataset.mode;
    render();
    if(currentMode==='chat')loadAssistantConversation(currentProject?.id,false);
    else loadLetterData(currentProject?.id);
    return;
  }

  const chatQuestion=event.target.closest('[data-chat-question]');
  if(chatQuestion){sendProjectQuestion(chatQuestion.dataset.chatQuestion);return;}

  if(event.target.closest('[data-dashboard-refresh]')){loadDashboardData(currentProject?.id);return;}
  const notificationRead=event.target.closest('[data-notification-read]');
  if(notificationRead&&currentProject){
    apiRequest(`/api/projects/${currentProject.id}/notifications/${notificationRead.dataset.notificationRead}/read`,{method:'PATCH',body:JSON.stringify({})})
      .then(()=>loadDashboardData(currentProject.id)).catch(error=>showToast(error.message,true));
    return;
  }

  const filterButton = event.target.closest('[data-filter]');
  if (filterButton) {
    currentFilter = filterButton.dataset.filter;
    render();
    return;
  }

  const letterAction=event.target.closest('[data-letter-action]')?.dataset.letterAction;
  if(letterAction==='clear'){clearLetterDraft();render();return;}
  if(letterAction==='polish'){
    const input=document.querySelector('#letter-original');letterOriginal=input?.value||'';
    if(!letterOriginal.trim()){showToast('먼저 전하고 싶은 내용을 입력해 주세요.',true);return;}
    const result=window.mockPolishLetter(letterOriginal);letterDraft=result.draft;letterModeNote=result.note;render();return;
  }
  if(letterAction==='refresh'){loadLetterData(currentProject?.id);return;}
  if(letterAction==='close-detail'){activeLetter=null;render();return;}
  if(letterAction==='send'){sendPrivateLetter();return;}
  const receivedLetter=event.target.closest('[data-letter-id]');
  if(receivedLetter){openPrivateLetter(receivedLetter.dataset.letterId);return;}
  if (event.target.closest('[data-action="prototype-notice"]')) {
    showToast('초안은 이 브라우저 화면에서만 유지됩니다.', true);
  }
});

document.addEventListener('change', (event) => {
  if(event.target.matches('#letter-original')){letterOriginal=event.target.value;letterRequestKey=null;}
  if(event.target.matches('#letter-final')){letterDraft=event.target.value;letterRequestKey=null;}
  if(event.target.matches('#letter-recipient'))letterRequestKey=null;
  if(event.target.matches('[data-submission-mode]')){
    const form=event.target.closest('form');const isLink=event.target.value==='link';
    form.querySelector('[name="file"]').hidden=isLink;form.querySelector('[name="file"]').required=!isLink;
    form.querySelector('[name="url"]').hidden=!isLink;form.querySelector('[name="url"]').required=isLink;
  }
  if (event.target.matches('[data-task-status]')) {
    apiRequest(`/api/work/tasks/${event.target.dataset.taskStatus}`, { method:'PATCH', body:JSON.stringify({status:event.target.value}) })
      .then(async()=>{await loadProjectData();render();}).catch(e=>showToast(e.message,true));
  }
  if (event.target.id !== 'record-file' || !event.target.files?.length) return;
  selectedRecordFile = event.target.files[0];
  const status = document.querySelector('#upload-status');
  const preview = document.querySelector('#record-preview');
  const uploadButton = document.querySelector('#record-analyze');
  if (selectedRecordFile.size > 2 * 1024 * 1024) { status.textContent='협업 기록은 파일당 2MB 이하여야 합니다.'; selectedRecordFile=null; uploadButton.disabled=true; return; }
  if (!['.txt','.md'].includes(selectedRecordFile.name.slice(selectedRecordFile.name.lastIndexOf('.')).toLowerCase())) { status.textContent='TXT 또는 MD 파일만 선택할 수 있습니다.'; selectedRecordFile=null; uploadButton.disabled=true; return; }
  const reader = new FileReader();
  reader.onload = () => { preview.value=String(reader.result||''); status.textContent=`${selectedRecordFile.name} 미리보기입니다. 확인 후 Mock 분석을 실행하세요.`; uploadButton.disabled=false; };
  reader.readAsText(selectedRecordFile);
});

document.addEventListener('click', async (event) => {
  const draftButton = event.target.closest('[data-analysis-draft]');
  if (draftButton) {
    try { activeAnalysisDraft=(await apiRequest(`/api/work/analysis-drafts/${draftButton.dataset.analysisDraft}`)).draft; taskComparisons=[]; recordHistoryDiff=null; render(); }
    catch(e){showToast(e.message,true);}
    return;
  }
  const historyDiffButton=event.target.closest('[data-draft-history]');
  if(historyDiffButton){
    historyDiffButton.disabled=true;
    try{recordHistoryDiff=await apiRequest(`/api/work/analysis-drafts/${historyDiffButton.dataset.draftHistory}/history-diff`);render();}
    catch(e){historyDiffButton.disabled=false;showToast(e.message,true);}
    return;
  }
  const compareButton=event.target.closest('[data-compare-task]');
  if(compareButton){
    compareButton.disabled=true;
    try{const result=await apiRequest(`/api/work/analysis-drafts/${compareButton.dataset.draftId}/task-comparisons`,{method:'POST',body:JSON.stringify({})});activeAnalysisDraft=(await apiRequest(`/api/work/analysis-drafts/${compareButton.dataset.draftId}`)).draft;taskComparisons=result.reviews;render();showToast('기존 업무와 비교했습니다. Mock 제안이며 자동 변경은 없습니다.');}
    catch(e){compareButton.disabled=false;showToast(e.message,true);}
    return;
  }
  const reviewButton = event.target.closest('[data-review]');
  if (reviewButton) {
    reviewButton.disabled=true;
    try {
      const {draft,createdTaskId}=await apiRequest(`/api/work/analysis-drafts/${reviewButton.dataset.draftId}/items/${reviewButton.dataset.itemId}/review`,{method:'POST',body:JSON.stringify({decision:reviewButton.dataset.review})});
      activeAnalysisDraft=draft;taskComparisons=[];await loadProjectData();render();showToast(createdTaskId?'승인되어 프로젝트 업무에 반영했습니다.':reviewButton.dataset.review==='approve'?'분석 항목을 승인했습니다.':'분석 항목을 거절했습니다.');
    } catch(e){reviewButton.disabled=false;showToast(e.message,true);}
    return;
  }
  const historyButton = event.target.closest('[data-history]');
  if (historyButton) {
    const taskId=historyButton.dataset.history;
    try {
      const data=await apiRequest(`/api/work/tasks/${taskId}/submissions`);
      submissionHistory[taskId]=data.submissions;
      const area=document.querySelector(`#submission-history-${taskId}`);
      area.innerHTML=data.submissions.length ? data.submissions.map(s=>{const lateMs=s.is_late?new Date(s.submitted_at)-new Date(data.deadline):0;const lateText=lateMs?` · 지각 ${Math.floor(lateMs/86400000)}일 ${Math.floor(lateMs%86400000/3600000)}시간 ${Math.floor(lateMs%3600000/60000)}분`:'';const action=s.submission_type==='link'?`<a href="${escapeHtml(s.original_name)}" target="_blank" rel="noopener noreferrer">링크 열기</a>`:`<a href="/api/work/submissions/${s.id}/download">다운로드</a>`;return `<div class="history-row"><span>${s.submission_type==='link'?'외부 링크':escapeHtml(s.original_name)} · ${seoulTime(s.submitted_at)} · ${s.is_late?'지각 제출'+lateText:'정시 제출'}</span>${action}</div>`;}).join('') : '<p>제출 이력이 없습니다.</p>';
    } catch(e){showToast(e.message,true);}
  }
});

document.addEventListener('change', (event) => {
  if (event.target.matches('#record-file')) return;
});

document.addEventListener('submit', (event) => {
  if (event.target.matches('#chat-form')) {
    event.preventDefault();const form=event.target;const question=new FormData(form).get('question');
    sendProjectQuestion(question).then((sent)=>{if(sent&&currentView==='assistant'&&currentMode==='chat')render();});
  }
  if (event.target.matches('#create-project-form')) {
    event.preventDefault();
    const form = event.target;
    const data = Object.fromEntries(new FormData(form));
    apiRequest('/api/projects', { method: 'POST', body: JSON.stringify(data) })
      .then(async ({ project }) => {
        await refreshProjects(project.id);
        await selectProject(project.id);
        form.reset();
        setProjectDialogStatus('프로젝트를 생성했습니다.', 'success');
      })
      .catch((error) => setProjectDialogStatus(error.message, 'error'));
  }
  if (event.target.matches('#join-project-form')) {
    event.preventDefault();
    const form = event.target;
    const data = Object.fromEntries(new FormData(form));
    apiRequest('/api/projects/join', { method: 'POST', body: JSON.stringify(data) })
      .then(async ({ project, alreadyMember }) => {
        await refreshProjects(project.id);
        await selectProject(project.id);
        form.reset();
        setProjectDialogStatus(alreadyMember ? '이미 참여 중인 프로젝트입니다.' : '프로젝트에 참여했습니다.', 'success');
      })
      .catch((error) => setProjectDialogStatus(error.message, 'error'));
  }
  if (event.target.matches('#create-task-form')) {
    event.preventDefault();
    const data=Object.fromEntries(new FormData(event.target));
    data.dueAt=new Date(data.dueAt).toISOString();
    apiRequest(`/api/work/projects/${currentProject.id}/tasks`,{method:'POST',body:JSON.stringify(data)})
      .then(async()=>{await loadProjectData();event.target.reset();render();showToast('업무를 생성했습니다.');})
      .catch(e=>showToast(e.message,true));
  }
  if (event.target.matches('[data-task-review-form]')) {
    event.preventDefault();const form=event.target;const values=Object.fromEntries(new FormData(form));
    values.fields=[...form.querySelectorAll('[name="fields"]:checked')].map(input=>input.value);
    values.targetTaskId=form.querySelector(`[name="targetTaskId-${form.dataset.itemId}"]:checked`)?.value;
    values.dueAt=values.dueAt?new Date(values.dueAt).toISOString():null;
    const submit=form.querySelector('button[type="submit"]');submit.disabled=true;
    apiRequest(`/api/work/analysis-drafts/${form.dataset.draftId}/task-comparisons/${form.dataset.itemId}/apply`,{method:'POST',body:JSON.stringify(values)})
      .then(async(result)=>{activeAnalysisDraft=(await apiRequest(`/api/work/analysis-drafts/${form.dataset.draftId}`)).draft;await loadProjectData();const comparisons=await apiRequest(`/api/work/analysis-drafts/${form.dataset.draftId}/task-comparisons`,{method:'POST',body:JSON.stringify({})});taskComparisons=comparisons.reviews;render();showToast(result.status==='ignored'?'후보를 무시했습니다.':values.action==='create'?'승인한 신규 업무를 생성했습니다.':'승인한 변경을 기존 업무에 반영했습니다.');})
      .catch(e=>{submit.disabled=false;showToast(e.message,true);});
  }
  if (event.target.matches('[data-submit-task]')) {
    event.preventDefault(); const form=event.target;const taskId=form.dataset.submitTask;const method=form.querySelector('[name="submissionType"]').value;
    (async()=>{
      let submission;
      if(method==='link'){
        ({submission}=await apiRequest(`/api/work/tasks/${taskId}/submission-links`,{method:'POST',body:JSON.stringify({url:form.querySelector('[name="url"]').value})}));
      }else{
        const file=form.querySelector('[name="file"]').files[0];if(!file)throw new Error('제출 파일을 선택해 주세요.');
        if(file.size>50*1024*1024)throw new Error('파일은 50MB 이하여야 합니다. 50MB를 초과하면 HTTPS 공유 링크를 제출하세요.');
        const hash=await fileDigest(file);const intent=await apiRequest(`/api/work/tasks/${taskId}/submission-uploads`,{method:'POST',body:JSON.stringify({originalName:file.name,byteSize:file.size,mimeType:fileMime(file),sha256:hash})});
        try{await uploadWithSignedUrl(file,intent);({submission}=await apiRequest(`/api/work/submission-uploads/${intent.uploadId}/complete`,{method:'POST',body:JSON.stringify({})}));}catch(e){await apiRequest(`/api/work/uploads/${intent.uploadId}/cancel`,{method:'POST',body:JSON.stringify({})}).catch(()=>{});throw e;}
      }
      await loadProjectData();render();showToast(submission.is_late?`지각 제출 완료 · ${seoulTime(submission.submitted_at)}`:`제출 완료 · ${seoulTime(submission.submitted_at)}`);
    })().catch(e=>showToast(e.message,true));
  }
  if (event.target.matches('#record-analyze-form')) {
    event.preventDefault(); if(!selectedRecordFile||!currentProject)return;
    const file=selectedRecordFile;const text=document.querySelector('#record-preview').value;const button=document.querySelector('#record-analyze');button.disabled=true;
    (async()=>{const {draft,notice}=await apiRequest(`/api/work/projects/${currentProject.id}/analysis-drafts`,{method:'POST',body:JSON.stringify({originalName:file.name,text})});activeAnalysisDraft=draft;selectedRecordFile=null;taskComparisons=[];recordHistoryDiff=null;await loadProjectData();render();showToast(notice);})()
      .catch(e=>{const status=document.querySelector('#upload-status');if(status)status.textContent=e.message;button.disabled=false;});
  }
  if (event.target.matches('[data-analysis-edit]')) {
    event.preventDefault();const form=event.target;const values=Object.fromEntries(new FormData(form));
    values.dueAt=values.dueAt?new Date(values.dueAt).toISOString():null;
    apiRequest(`/api/work/analysis-drafts/${form.dataset.draftId}/items/${form.dataset.itemId}`,{method:'PATCH',body:JSON.stringify(values)})
      .then(({draft})=>{activeAnalysisDraft=draft;render();showToast('분석 항목을 수정했습니다.');}).catch(e=>showToast(e.message,true));
  }
});

menuToggle.addEventListener('click', () => {
  const open = !sidebar.classList.contains('is-open');
  sidebar.classList.toggle('is-open', open);
  mobileScrim.hidden = !open;
  menuToggle.setAttribute('aria-expanded', String(open));
});

mobileScrim.addEventListener('click', closeMobileMenu);

document.querySelector('#workspace-picker').addEventListener('click', openProjectDialog);
document.querySelector('#workspace-create').addEventListener('click', async () => {
  await openProjectDialog();
  document.querySelector('#new-project-name').focus();
});
document.querySelector('#logout-button').addEventListener('click', async () => {
  const button = document.querySelector('#logout-button');
  button.disabled = true;
  try {
    await apiRequest('/api/auth/logout', { method: 'POST' });
    window.location.assign('/login.html');
  } catch (error) {
    button.disabled = false;
    showToast(`로그아웃하지 못했습니다. ${error.message}`, true);
  }
});

projectDialog.addEventListener('click', (event) => {
  if (event.target === projectDialog) projectDialog.close();
});

initializeApp();
