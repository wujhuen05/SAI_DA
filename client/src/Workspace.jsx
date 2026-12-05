import { Bell, Bot, ClipboardCheck, FileSearch, Folder, House, Mail, Route as RoadmapIcon, Settings } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { api, json, messageOf } from './api.js';
import { ProjectContext, projectRoles, useAuth } from './session.js';
import {
  BrandLogo,
  ErrorNotice,
  MotionBackground,
  NoProject,
  PageLoading,
  PageTransition,
} from './ui.jsx';
import ProjectToast from './ProjectToast.jsx';
import Home from './pages/Home.jsx';
import Guide, { PageTip, readGuideState, saveGuideState } from './pages/Guide.jsx';
import PersonalSettings from './pages/PersonalSettings.jsx';
import ProjectSettings from './pages/ProjectSettings.jsx';
import Notifications from './pages/Notifications.jsx';
import Roadmap from './pages/Roadmap.jsx';
import Tasks from './pages/Tasks.jsx';
import Records from './pages/Records.jsx';
import Assistant from './pages/Assistant.jsx';
import Letters from './pages/Letters.jsx';
import KakaoNotificationSettings from './pages/KakaoNotificationSettings.jsx';

const pages = [
  ['home', '내 홈', House, Home],
  ['tasks', '업무와 제출', ClipboardCheck, Tasks],
  ['roadmap', '프로젝트 로드맵', RoadmapIcon, Roadmap],
  ['records', '기록 분석', FileSearch, Records],
  ['assistant', '내 AI 도우미', Bot, Assistant],
  ['letters', '마음의 편지', Mail, Letters],
  ['notifications', '알림함', Bell, Notifications],
  ['project', '프로젝트 상세', Folder, ProjectSettings],
  ['personal', '개인 설정', Settings, PersonalSettings],
  ['settings', '카카오 알림', Bell, KakaoNotificationSettings],
];

export default function Workspace() {
  const { user, setUser } = useAuth();
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const accountNotice = getKakaoNotice(new URLSearchParams(search));
  const storageKey = `saida.project.${user.id}`;
  const [projectId, setProjectId] = useState(() => {
    try {
      return localStorage.getItem(storageKey) || localStorage.getItem('saida.selectedProjectId') || '';
    } catch {
      return '';
    }
  });
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [projectError, setProjectError] = useState('');
  const [menu, setMenu] = useState('');
  const [projectMode, setProjectMode] = useState('');
  const [guideStep, setGuideStep] = useState(0);
  const [guideDismissed, setGuideDismissed] = useState(() => readGuideState(user.id, 'welcome'));
  const [mobileOpen, setMobileOpen] = useState(false);
  const [logoutBusy, setLogoutBusy] = useState(false);
  const [logoutError, setLogoutError] = useState('');
  const [accountError, setAccountError] = useState('');
  const [accountBusy, setAccountBusy] = useState(false);
  const currentProject = projects.find((project) => project.id === projectId) ?? projects[0];
  const routeTitle = pathname === '/app/guide' ? '이용 가이드' : pages.find(([path]) => pathname === `/app/${path}`)?.[1];

  function selectProject(id) {
    setProjectId(id);
    setMobileOpen(false);
    try {
      localStorage.setItem(storageKey, id);
    } catch {
      /* storage is optional */
    }
  }

  async function refreshProjects(signal) {
    setLoading(true);
    setProjectError('');
    try {
      const { projects: list } = await api('/api/projects', { signal });
      setProjects(list);
    } catch (error) {
      if (!signal?.aborted) setProjectError(messageOf(error));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    refreshProjects(controller.signal);
    return () => controller.abort();
  }, []);

  useEffect(() => {
    setMenu('');
    setMobileOpen(false);
  }, [pathname]);

  useEffect(() => {
    function dismiss(event) {
      if (event.key !== 'Escape') return;
      if (menu) setMenu('');
      else setMobileOpen(false);
    }
    window.addEventListener('keydown', dismiss);
    return () => window.removeEventListener('keydown', dismiss);
  }, [menu]);

  async function saveProject(mode, values) {
    const { project } = await api(
      mode === 'create' ? '/api/projects' : '/api/projects/join',
      json('POST', values),
    );
    setProjects((list) =>
      list.some(({ id }) => id === project.id)
        ? list
        : [
            { ...project, inviteCode: project.invite_code, memberCount: project.memberCount ?? 1 },
            ...list,
          ],
    );
    selectProject(project.id);
    if (guideStep === 0 && (pathname === '/app/guide' || (user.newAccount && !guideDismissed))) setGuideStep(1);
    setMenu('');
    await refreshProjects();
  }

  async function logout() {
    setLogoutBusy(true);
    setLogoutError('');
    try {
      await api('/api/auth/logout', { method: 'POST' });
      setUser(null);
    } catch (error) {
      setLogoutError(messageOf(error));
    } finally {
      setLogoutBusy(false);
    }
  }

  async function linkKakaoAccount() {
    setAccountBusy(true);
    setAccountError('');
    try {
      const { authorizationUrl } = await api('/api/auth/kakao/link', { method: 'POST' });
      window.location.assign(authorizationUrl);
    } catch (error) {
      setAccountError(messageOf(error));
      setAccountBusy(false);
    }
  }

  function openProjects(mode = '') {
    setProjectMode(typeof mode === 'string' ? mode : '');
    setMobileOpen(true);
    setMenu('projects');
  }

  function finishGuide() {
    saveGuideState(user.id, 'welcome');
    setGuideDismissed(true);
    if (pathname === '/app/guide') navigate('/app/home');
  }

  const guideProps = { step: guideStep, setStep: setGuideStep, finish: finishGuide, project: currentProject, openProjects };

  return (
    <ProjectContext.Provider value={{ currentProject }}>
      <MotionBackground variant="workspace" clouds={pathname === '/app/home' || pathname === '/app/roadmap'} />
      <div className="app-frame">
        {currentProject && !['/app/home', '/app/notifications'].includes(pathname) && (
          <ProjectToast key={currentProject.id} projectId={currentProject.id} userId={user.id} />
        )}
        {mobileOpen && (
          <button
            className="mobile-scrim visible"
            type="button"
            aria-label="메뉴 닫기"
            onClick={() => setMobileOpen(false)}
          />
        )}
        <aside
          id="workspace-sidebar"
          className={`sidebar ${mobileOpen ? 'open' : ''}`}
          aria-label="사이:다 메뉴"
        >
          <Link to="/app/home" className="brand workspace-brand" aria-label="사이:다 홈">
            <BrandLogo />
          </Link>
          <div className="sidebar-scroll">
            <button
              className="workspace-trigger"
              aria-expanded={menu === 'projects'}
              aria-controls="project-options"
              onClick={() => { setProjectMode(''); setMenu(menu === 'projects' ? '' : 'projects'); }}
            >
              <span className="project-mark" aria-hidden="true">
                {currentProject?.name.slice(0, 1) || '＋'}
              </span>
              <span className="workspace-label">
                <small>프로젝트</small>
                <strong>{currentProject?.name || (loading ? '불러오는 중…' : '프로젝트 선택')}</strong>
              </span>
              <span aria-hidden="true" className="workspace-chevron">
                ⌄
              </span>
            </button>
            {menu === 'projects' && (
              <ProjectSwitcher
                key={projectMode}
                initialMode={projectMode}
                projects={projects}
                currentProject={currentProject}
                save={saveProject}
                choose={(id) => {
                  selectProject(id);
                  setMenu('');
                }}
              />
            )}
            <nav className="main-nav" aria-label="워크스페이스">
              {pages.map(([path, label, Icon]) => (
                <NavLink
                  to={`/app/${path}`}
                  key={path}
                  onClick={() => {
                    setMenu('');
                    setMobileOpen(false);
                  }}
                >
                  <Icon
                    className="nav-symbol"
                    size={20}
                    strokeWidth={1.8}
                    aria-hidden="true"
                    focusable="false"
                  />
                  {label}
                </NavLink>
              ))}
            </nav>
          </div>
          <div className="sidebar-bottom">
            <Link className="sidebar-guide" to="/app/guide" onClick={() => { setGuideStep(0); setMobileOpen(false); setMenu(''); }}>이용 가이드</Link>
            {menu === 'profile' && (
              <div id="profile-actions" className="profile-actions">
              {user.kakaoLinked ? (
                <p className="profile-provider-status">카카오 계정 연결됨</p>
              ) : (
                <button className="profile-link-account" type="button" disabled={accountBusy} onClick={linkKakaoAccount}>
                  카카오 계정 연결
                </button>
              )}
              {accountError && <ErrorNotice>{accountError}</ErrorNotice>}
                <button className="logout" disabled={logoutBusy} onClick={logout}>
                  {logoutBusy ? '로그아웃 중…' : '로그아웃'}
                </button>
                <ErrorNotice>{logoutError}</ErrorNotice>
              </div>
            )}
            <button
              className="profile"
              aria-expanded={menu === 'profile'}
              aria-controls="profile-actions"
              onClick={() => setMenu(menu === 'profile' ? '' : 'profile')}
            >
              <span className="profile-avatar" aria-hidden="true">
                {user.displayName.slice(0, 1)}
              </span>
              <span className="profile-copy">
                <strong>{user.displayName}</strong>
                <small>{user.email || '카카오 계정'}</small>
              </span>
              <span aria-hidden="true">⌃</span>
            </button>
          </div>
        </aside>
        <div className="main-column">
          <header className="topbar">
            <div className="topbar-left">
              <button
                className="menu-toggle"
                aria-label="메뉴 열기"
                aria-controls="workspace-sidebar"
                aria-expanded={mobileOpen}
                onClick={() => setMobileOpen(!mobileOpen)}
              >
                ☰
              </button>
              <div className="breadcrumbs">
                {currentProject?.name || '프로젝트 미선택'} <span aria-hidden="true"> / </span>{' '}
                <strong>{routeTitle}</strong>
              </div>
            </div>
          </header>
          {accountNotice && (
            <p className={`notice workspace-account-notice${accountNotice.error ? ' error' : ''}`} role="status">
              {accountNotice.message}
            </p>
          )}
          {accountError && !menu && (
            <p className="notice error workspace-account-notice" role="alert">{accountError}</p>
          )}
          {projectError && (
            <div className="page !py-3">
              <ErrorNotice>{projectError}</ErrorNotice>
              <button className="button secondary mt-2" onClick={() => refreshProjects()}>
                프로젝트 목록 다시 불러오기
              </button>
            </div>
          )}
          <PageTransition key={pathname}>
            {(currentProject || pathname === '/app/settings' || pathname === '/app/personal') && (
              <PageTip key={pathname} userId={user.id} page={pathname.split('/').at(-1)} />
            )}
            <Routes>
              <Route path="home" element={loading && !currentProject ? <PageLoading /> :
                <Home key={currentProject?.id ?? 'empty'} openProjects={openProjects} projectsAvailable={projects.length > 0}
                  guide={!projectError && user.newAccount && !guideDismissed ? <Guide {...guideProps} /> : null} />} />
              <Route path="guide" element={<Guide {...guideProps} standalone />} />
              {pages.filter(([path]) => path !== 'home').map(([path, label, , Page]) => (
                <Route
                  key={path}
                  path={path}
                  element={
                    path === 'settings' ? (
                      <Page
                        onLinkKakao={linkKakaoAccount}
                        onAccountChanged={() => api('/api/auth/me').then(({ user: nextUser }) => setUser(nextUser))}
                      />
                    ) : path === 'personal' ? <Page /> : currentProject ? (
                      <Page key={currentProject.id} />
                    ) : loading ? (
                      <PageLoading />
                    ) : (
                      <NoProject title={label} onPick={openProjects} />
                    )
                  }
                />
              ))}
              <Route path="*" element={<Navigate to="/app/home" replace />} />
            </Routes>
          </PageTransition>
        </div>
      </div>
    </ProjectContext.Provider>
  );
}

function getKakaoNotice(params) {
  if (params.get('kakaoLinked') === '1') {
    return { message: '카카오 계정을 연결했습니다.' };
  }
  if (params.get('kakaoLogin') === '1') {
    return { message: '카카오 계정으로 로그인했습니다.' };
  }
  const errorMessages = {
    not_configured: '카카오 로그인이 아직 설정되지 않았습니다.',
    session_unavailable: '로그인 세션을 사용할 수 없습니다. 잠시 후 다시 시도해 주세요.',
    link_login_required: '먼저 사이:다 계정에 로그인한 뒤 카카오 계정을 연결해 주세요.',
    invalid_state: '로그인 요청이 만료되었거나 확인되지 않았습니다. 다시 시도해 주세요.',
    cancelled: '카카오 로그인을 취소했습니다.',
    account_in_use: '이 카카오 계정은 다른 사이:다 계정에 연결되어 있습니다.',
    email_exists: '이메일이 같은 기존 계정이 있습니다. 이메일로 로그인한 뒤 프로필에서 카카오 계정을 연결해 주세요. 자동 연결하지 않았습니다.',
    migration_required: '카카오 계정 연결을 위한 DB 마이그레이션이 먼저 필요합니다.',
    unavailable: '카카오 로그인을 완료하지 못했습니다. 설정을 확인한 뒤 다시 시도해 주세요.'
  };
  const message = errorMessages[params.get('kakaoError')];
  return message ? { message, error: true } : null;
}

function ProjectSwitcher({ projects, currentProject, choose, save, initialMode }) {
  const [mode, setMode] = useState(initialMode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function changeMode(next) {
    setMode(next);
    setError('');
  }

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await save(mode, Object.fromEntries(new FormData(event.currentTarget)));
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="project-menu" id="project-options" aria-label="프로젝트 선택">
      <div className="project-list">
        {projects.map((project) => (
          <button
            key={project.id}
            className={`project-choice ${currentProject?.id === project.id ? 'selected' : ''}`}
            aria-pressed={currentProject?.id === project.id}
            type="button"
            disabled={busy}
            onClick={() => choose(project.id)}
          >
            <span className="project-mark" aria-hidden="true">
              {project.name.slice(0, 1)}
            </span>
            <span>
              <strong>{project.name}</strong>
              <small>
                {projectRoles[project.role]} · {project.memberCount}명
              </small>
            </span>
          </button>
        ))}
      </div>
      {mode ? (
        <form className="project-form-inline" onSubmit={submit}>
          {mode === 'create' ? (
            <>
              <label className="field">
                프로젝트명
                <input className="input" name="name" maxLength={100} required autoFocus />
              </label>
              <label className="field">
                설명 (선택)
                <textarea className="textarea" name="description" maxLength={1000} />
              </label>
            </>
          ) : (
            <label className="field">
              초대 코드
              <input
                className="input"
                name="inviteCode"
                minLength={12}
                maxLength={32}
                required
                autoFocus
              />
            </label>
          )}
          <ErrorNotice>{error}</ErrorNotice>
          <div className="flex flex-wrap gap-2">
            <button className="button small" disabled={busy}>
              {busy ? '저장 중…' : mode === 'create' ? '프로젝트 만들기' : '참여하기'}
            </button>
            <button
              type="button"
              className="button ghost small"
              disabled={busy}
              onClick={() => changeMode('')}
            >
              취소
            </button>
          </div>
        </form>
      ) : (
        <div className="project-menu-actions">
          <button className="button ghost small" onClick={() => changeMode('create')}>
            ＋ 새 프로젝트 만들기
          </button>
          <button className="button ghost small" onClick={() => changeMode('join')}>
            초대 코드로 참여
          </button>
        </div>
      )}
    </section>
  );
}
