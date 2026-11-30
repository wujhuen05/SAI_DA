import React, { useEffect, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { api, json, messageOf } from './api.js';
import { ProjectContext, projectRoles, useAuth } from './session.js';
import { BRAND, ErrorNotice, NoProject, PageLoading } from './ui.jsx';
import ProjectToast from './ProjectToast.jsx';
import Home from './pages/Home.jsx';
import Tasks from './pages/Tasks.jsx';
import Records from './pages/Records.jsx';
import Assistant from './pages/Assistant.jsx';
import Letters from './pages/Letters.jsx';

const pages = [
  ['home', '내 홈', '⌂', Home],
  ['tasks', '업무와 제출', '✓', Tasks],
  ['records', '기록 분석', '▤', Records],
  ['assistant', '내 AI 도우미', '✳', Assistant],
  ['letters', '마음의 편지', '♡', Letters],
];

export default function Workspace() {
  const { user, setUser } = useAuth();
  const { pathname } = useLocation();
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
  const [mobileOpen, setMobileOpen] = useState(false);
  const [logoutBusy, setLogoutBusy] = useState(false);
  const [logoutError, setLogoutError] = useState('');
  const currentProject = projects.find((project) => project.id === projectId);
  const routeTitle = pages.find(([path]) => pathname === `/app/${path}`)?.[1];

  function selectProject(id) {
    setProjectId(id);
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

  function openProjects() {
    setMobileOpen(true);
    setMenu('projects');
  }

  return (
    <ProjectContext.Provider value={{ currentProject }}>
      <div className="app-frame">
        {currentProject && (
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
            <img src={BRAND} alt="사이:다" />
          </Link>
          <div className="sidebar-scroll">
            <button
              className="workspace-trigger"
              aria-expanded={menu === 'projects'}
              aria-controls="project-options"
              onClick={() => setMenu(menu === 'projects' ? '' : 'projects')}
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
              {pages.map(([path, label, icon]) => (
                <NavLink
                  to={`/app/${path}`}
                  key={path}
                  onClick={() => {
                    setMenu('');
                    setMobileOpen(false);
                  }}
                >
                  <span className="nav-symbol" aria-hidden="true">
                    {icon}
                  </span>
                  {label}
                </NavLink>
              ))}
            </nav>
          </div>
          <div className="sidebar-bottom">
            {menu === 'profile' && (
              <div id="profile-actions" className="profile-actions">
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
                <small>{user.email}</small>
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
          {projectError && (
            <div className="page !py-3">
              <ErrorNotice>{projectError}</ErrorNotice>
              <button className="button secondary mt-2" onClick={() => refreshProjects()}>
                프로젝트 목록 다시 불러오기
              </button>
            </div>
          )}
          <Routes>
            {pages.map(([path, label, , Page]) => (
              <Route
                key={path}
                path={path}
                element={
                  currentProject ? (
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
        </div>
      </div>
    </ProjectContext.Provider>
  );
}

function ProjectSwitcher({ projects, currentProject, choose, save }) {
  const [mode, setMode] = useState('');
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
