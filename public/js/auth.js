const authStatus = document.querySelector('#auth-status');
const loginForm = document.querySelector('#login-form');
const registerForm = document.querySelector('#register-form');
const title = document.querySelector('#auth-title');
const description = document.querySelector('#auth-description');
const submitButtons = document.querySelectorAll('.auth-submit');
let authReady = false;

function showStatus(message, kind = 'error') {
  authStatus.textContent = message;
  authStatus.className = `auth-status${kind ? ` is-${kind}` : ''}`;
}

function setMode(mode) {
  const registering = mode === 'register';
  loginForm.hidden = registering;
  registerForm.hidden = !registering;
  document.querySelectorAll('[data-auth-mode]').forEach((tab) => {
    const active = tab.dataset.authMode === mode;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', String(active));
  });
  title.textContent = registering ? '사이:다와 시작해요' : '다시 만나 반가워요';
  description.textContent = registering
    ? '계정을 만들고 팀 프로젝트를 함께 시작하세요.'
    : '이메일로 로그인하고 팀의 흐름을 이어가세요.';
  showStatus('');
}

async function requestJson(path, options = {}) {
  const response = await fetch(path, {
    credentials: 'same-origin',
    ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers }
  });
  const payload = response.status === 204 ? {} : await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.message || '요청을 처리하지 못했습니다.');
    error.status = response.status;
    error.code = payload.error;
    throw error;
  }
  return payload;
}

function setSubmitting(submitting, form) {
  submitButtons.forEach((button) => {
    button.disabled = submitting || !authReady;
    if (button.form === form) button.textContent = submitting
      ? '확인 중...'
      : (form === loginForm ? '로그인' : '계정 만들기');
  });
}

document.querySelectorAll('[data-auth-mode]').forEach((tab) => {
  tab.addEventListener('click', () => setMode(tab.dataset.authMode));
});

async function submitAuth(event, mode) {
  event.preventDefault();
  if (!authReady) return showStatus('Neon DB와 서버 세션 설정이 완료된 뒤 사용할 수 있습니다.');
  const form = event.currentTarget;
  const data = Object.fromEntries(new FormData(form));
  setSubmitting(true, form);
  showStatus('계정을 확인하고 있어요.', '');
  try {
    await requestJson(`/api/auth/${mode}`, { method: 'POST', body: JSON.stringify(data) });
    showStatus('로그인되었습니다. 홈으로 이동합니다.', 'success');
    window.location.assign('/legacy');
  } catch (error) {
    showStatus(error.message);
  } finally {
    setSubmitting(false, form);
  }
}

loginForm.addEventListener('submit', (event) => submitAuth(event, 'login'));
registerForm.addEventListener('submit', (event) => submitAuth(event, 'register'));

document.addEventListener('error', (event) => {
  const image = event.target;
  if (!(image instanceof HTMLImageElement)) return;
  const fallback = document.createElement('span');
  fallback.className = 'image-fallback';
  fallback.textContent = image.alt;
  image.replaceWith(fallback);
}, true);

async function initializeAuth() {
  submitButtons.forEach((button) => { button.disabled = true; });
  try {
    const response = await fetch('/api/health', { credentials: 'same-origin' });
    const health = await response.json();
    authReady = response.ok && health.features?.authentication;
    if (!authReady) {
      const missing = [];
      if (!health.database?.configured) missing.push('DATABASE_URL');
      if (!health.session?.configured) missing.push('SESSION_SECRET');
      if (health.database?.configured && !health.database?.connected) missing.push('Neon 연결 확인');
      if (health.database?.connected && !health.database?.migrated) missing.push('DB 마이그레이션 실행');
      showStatus(`서버 설정이 필요합니다: ${missing.join(', ') || '인증 서비스 확인'}. README의 설정 절차를 확인하세요.`);
      return;
    }
    submitButtons.forEach((button) => { button.disabled = false; });
    try {
      await requestJson('/api/auth/me');
      window.location.replace('/legacy');
    } catch (error) {
      if (error.status !== 401) showStatus(error.message);
    }
  } catch {
    showStatus('인증 서버에 연결할 수 없습니다. 개발 서버가 실행 중인지 확인하세요.');
  }
}

initializeAuth();