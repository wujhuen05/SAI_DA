import { ArrowRight, Bell, ClipboardList, Route } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, dateTime, messageOf } from '../api.js';
import { useAuth, useProjects } from '../session.js';
import { BrandLogo, ErrorNotice, Mascot, PanelHeader } from '../ui.jsx';
import { NotificationList } from './Notifications.jsx';

const statusLabels = { not_started: '대기', in_progress: '진행 중', blocked: '보류' };

export default function Home({ openProjects, projectsAvailable, guide }) {
  const { user } = useAuth();
  const { currentProject: project } = useProjects();
  const [data, setData] = useState(null);
  const [milestone, setMilestone] = useState(undefined);
  const [error, setError] = useState('');
  const projectId = project?.id;

  useEffect(() => {
    if (!projectId) return;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    api(`/api/projects/${projectId}/dashboard?view=home`, options).then(setData)
      .catch((cause) => { if (!controller.signal.aborted) setError(messageOf(cause)); });
    api(`/api/projects/${projectId}/roadmap?summary=1`, options).then(({ summary }) => setMilestone(summary?.nearest ?? null))
      .catch(() => { if (!controller.signal.aborted) setMilestone(null); });
    return () => controller.abort();
  }, [projectId]);

  function markRead(id) {
    setData((previous) => ({ ...previous, notifications: previous.notifications.map((item) =>
      item.id === id ? { ...item, read_at: new Date().toISOString() } : item) }));
  }

  const hideEmptyPreviews = data?.project_total === 0;
  const showMilestone = Boolean(milestone) || !hideEmptyPreviews;
  const showNotifications = Boolean(data?.notifications.length) || !hideEmptyPreviews;
  const canManage = ['owner', 'admin'].includes(project?.role);
  return (
    <main className="page focus-home">
      <header className="focus-welcome card">
        <div className="focus-welcome-copy">
          <BrandLogo className="focus-logo" alt="" />
          <div>
            <h1>{project?.name ?? '내 홈'}</h1>
            <p>{user.displayName}님, 반가워요.{project && <> 마감이 가까운 업무부터 확인하세요.</>}</p>
          </div>
        </div>
        <div className="focus-welcome-action">
          <Mascot className="focus-mascot" />
          {project && <Link className="button secondary small" to="/app/tasks">업무 바로가기 <ArrowRight size={15} aria-hidden="true" /></Link>}
        </div>
      </header>
      {guide}
      {!project && <section className="card panel focus-empty">
        <PanelHeader title={projectsAvailable ? '프로젝트 선택' : '첫 프로젝트를 시작하세요'} />
        {projectsAvailable ? <button className="button mt-3" onClick={() => openProjects()}>프로젝트 선택</button> : <>
          <p>새 프로젝트를 만들거나 받은 초대 코드로 팀에 합류할 수 있어요.</p>
          <div className="focus-actions">
            <button className="button" onClick={() => openProjects('create')}>프로젝트 만들기</button>
            <button className="button secondary" onClick={() => openProjects('join')}>초대받은 프로젝트 참여하기</button>
          </div>
        </>}
      </section>}
      <ErrorNotice>{error}</ErrorNotice>
      {project && !data && !error && <p role="status">내 업무를 불러오는 중…</p>}
      {data && <>
        {data.open_tasks > 0 && <dl className="focus-metrics" aria-label="업무 요약">
          {[['내 업무', data.open_tasks], ['진행 중', data.in_progress], ['마감 임박', data.deadline_soon]].map(([label, count]) =>
            <div key={label}><dt>{label}</dt><dd>{count}</dd></div>)}
        </dl>}
        <section className="card panel">
          <PanelHeader title={data.project_total ? '지금 해야 할 업무' : canManage ? '첫 업무를 등록하세요' : '업무 등록 대기'}
            icon={<ClipboardList size={20} aria-hidden="true" />}
            action={data.project_total ? <Link className="focus-link" to="/app/tasks">전체 업무 보기</Link> : null} />
          {data.tasks.length > 0 ? <ul className="list focus-list">
            {data.tasks.map((task) => <li key={task.id}>
              <Link className="list-row focus-task" to={`/app/tasks?task=${encodeURIComponent(task.id)}`}>
                <span className="list-copy"><strong>{task.title}</strong><small>{task.due_at ? dateTime(task.due_at) : '마감 미지정'}</small></span>
                <span className={`tag ${task.status === 'in_progress' ? 'mint' : ''}`}>{statusLabels[task.status] ?? task.status}</span>
              </Link>
            </li>)}
          </ul> : data.project_total > 0 ? <p className="mt-3">지금 진행할 내 업무가 없습니다.</p> : canManage ? <>
            <p className="mt-3">업무명과 마감일을 입력해 첫 업무를 시작하세요.</p>
            <div className="focus-actions">
              <Link to="/app/tasks?new=1" className="button">첫 업무 등록하기</Link>
            </div>
          </> : <p className="mt-3">등록된 업무가 없습니다. 프로젝트 소유자나 관리자가 업무를 추가할 수 있어요.</p>}
        </section>
        {canManage && project.memberCount === 1 && <section className="card panel">
          <PanelHeader title="팀원과 함께 시작하세요"
            action={<Link className="button secondary small" to="/app/project">팀원 초대하기</Link>} />
        </section>}
        {(showMilestone || showNotifications) && <div className="focus-secondary">
          {showMilestone && <section className="card panel">
            <PanelHeader title="다음 마일스톤" icon={<Route size={20} aria-hidden="true" />}
              action={<Link className="focus-link" to="/app/roadmap">로드맵 보기</Link>} />
            {milestone ? <Link className="focus-task list-row" to={`/app/roadmap?milestone=${encodeURIComponent(milestone.id)}`}>
              <span className="list-copy"><strong>{milestone.title}</strong><small>{dateTime(milestone.due_at)}</small></span>
            </Link> : <p className="mt-3" role="status">{milestone === undefined ? '마일스톤을 불러오는 중…' : '예정된 마일스톤이 없습니다.'}</p>}
          </section>}
          {showNotifications && <section className="card panel">
            <PanelHeader title="최근 알림" icon={<Bell size={20} aria-hidden="true" />}
              action={<Link className="focus-link" to="/app/notifications">전체 알림함</Link>} />
            {data.notifications.length
              ? <NotificationList projectId={projectId} items={data.notifications} onRead={markRead} preview />
              : <p className="mt-3">새로 표시할 알림이 없습니다.</p>}
          </section>}
        </div>}
        {(!showMilestone || !showNotifications) && <nav className="focus-actions" aria-label="프로젝트 바로가기">
          {!showMilestone && <Link className="focus-link" to="/app/roadmap">로드맵 보기</Link>}
          {!showNotifications && <Link className="focus-link" to="/app/notifications">전체 알림함</Link>}
        </nav>}
      </>}
    </main>
  );
}
