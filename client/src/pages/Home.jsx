import { Bell, ClipboardList, Clock3, FolderOpen } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { RoadmapSummary } from './Roadmap.jsx';
import { Link, useNavigate } from 'react-router-dom';
import { api, dateTime, json, messageOf } from '../api.js';
import { projectRoles, useAuth, useProjects } from '../session.js';
import { BrandLogo, ErrorNotice, PageHeading, PanelHeader, RPGDialogue, TaskSubmissionTag } from '../ui.jsx';

export default function Home() {
  const { user } = useAuth();
  const { currentProject: project } = useProjects();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState('');
  const [reminderPreferences, setReminderPreferences] = useState({ available: false, remindersEnabled: false, timeZone: 'Asia/Seoul' });
  const [preferenceBusy, setPreferenceBusy] = useState(false);
  const [preferenceNotice, setPreferenceNotice] = useState('');
  const [preferenceError, setPreferenceError] = useState('');
  const endpoint = `/api/projects/${project.id}`;

  useEffect(() => {
    const controller = new AbortController();
    api(`${endpoint}/dashboard`, { signal: controller.signal })
      .then(setData)
      .catch((cause) => {
        if (!controller.signal.aborted) setError(messageOf(cause));
      });
    return () => controller.abort();
  }, [endpoint]);

  useEffect(() => {
    const controller = new AbortController();
    api('/api/reminders/preferences', { signal: controller.signal })
      .then(setReminderPreferences)
      .catch((cause) => {
        if (!controller.signal.aborted) setPreferenceError(messageOf(cause));
      });
    return () => controller.abort();
  }, [user.id]);

  async function readNotification(id) {
    setPending(id);
    setError('');
    try {
      await api(`${endpoint}/notifications/${id}/read`, json('PATCH', {}));
      const { notifications, unreadCount } = await api(`${endpoint}/notifications`);
      setData((previous) => ({ ...previous, notifications, unreadNotificationCount: unreadCount }));
      return true;
    } catch (cause) {
      setError(messageOf(cause));
      return false;
    } finally {
      setPending('');
    }
  }

  async function saveReminderPreferences(event) {
    event.preventDefault();
    setPreferenceBusy(true);
    setPreferenceError('');
    setPreferenceNotice('');
    try {
      const saved = await api('/api/reminders/preferences', json('PUT', reminderPreferences));
      setReminderPreferences(saved);
      setPreferenceNotice('마감 리마인드 설정을 저장했어요.');
    } catch (cause) {
      setPreferenceError(messageOf(cause));
    } finally {
      setPreferenceBusy(false);
    }
  }

  async function openNotification(event, item) {
    event.preventDefault();
    if (!item.read_at && !(await readNotification(item.id))) return;
    if (item.related_task_id) navigate(`/app/tasks?task=${encodeURIComponent(item.related_task_id)}`);
    else if (item.related_milestone_id) navigate(`/app/roadmap?milestone=${encodeURIComponent(item.related_milestone_id)}`);
    else if (item.event_type === 'new_letter') navigate('/app/letters');
    else navigate('/app');
  }

  const total = data?.summary.total ?? 0;
  const submitted = data?.summary.submitted ?? 0;
  const submissionProgress = total ? Math.min(100, (submitted / total) * 100) : 0;

  return (
    <main className="page">
      <div className="hero home-hero">
        <div className="home-project-heading">
          <BrandLogo className="home-brand-logo" alt="" />
          <PageHeading title={project.name} />
        </div>
        <RPGDialogue
          mood="default"
          idle
          interactive
          action={
            <Link className="button small" to="/app/tasks">
              업무 보기 →
            </Link>
          }
        >
          반가워요, {user.displayName}님! 오늘의 업무와 마감 일정을 확인해 보세요.
        </RPGDialogue>
      </div>
      <ErrorNotice withMascot>{error}</ErrorNotice>
      {!data && !error && <p role="status">프로젝트 현황을 불러오는 중…</p>}
      {data && (
        <div className="stack">
          <section className="grid-3" aria-label="프로젝트 요약">
            {[
              ['전체 업무', 'total'],
              ['진행 중', 'in_progress'],
              ['제출 완료', 'submitted'],
            ].map(([label, field]) => (
              <div
                className={`metric-card ${field === 'submitted' ? 'metric-card--progress' : ''}`}
                key={field}
              >
                <span>{label}</span>
                <strong>{data.summary[field] ?? 0}</strong>
                {field === 'submitted' && (
                  <div
                    className="pixel-progress"
                    aria-hidden="true"
                    style={{ '--submission-progress': `${submissionProgress}%` }}
                  />
                )}
              </div>
            ))}
          </section>
          {(data.summary.deadline_soon > 0 || data.summary.deadline_today > 0) && (
            <RPGDialogue
              mood="reminder-warning"
              action={
                <Link className="button secondary small" to="/app/tasks">
                  업무 확인
                </Link>
              }
            >
              {data.summary.deadline_soon > 0 && `24시간 이내 마감 업무 ${data.summary.deadline_soon}개`}
              {data.summary.deadline_soon > 0 && data.summary.deadline_today > 0 && ' · '}
              {data.summary.deadline_today > 0 && `오늘 마감 ${data.summary.deadline_today}개`}
              {data.summary.overdue > 0 && ` · 미완료·미제출 마감 초과 ${data.summary.overdue}개`}
            </RPGDialogue>
          )}
          <section className="card panel" aria-label="마감 임박 요약">
            <PanelHeader title="마감 임박 요약" />
            <div className="grid-3 mt-4">
              <DeadlineMetric label="24시간 이내" value={data.summary.deadline_soon ?? 0} />
              <DeadlineMetric label="오늘 마감" value={data.summary.deadline_today ?? 0} />
              <DeadlineMetric label="마감 초과" value={data.summary.overdue ?? 0} overdue />
            </div>
            <p className="text-sm text-stone-600 mt-3">초과 알림은 완료 상태가 아니고 제출 기록도 없는 업무에만 생성됩니다. 완료와 제출 상태는 각각 표시합니다.</p>
          </section>
          <form className="card panel" onSubmit={saveReminderPreferences}>
            <PanelHeader title="내 마감 알림 설정" />
            {!reminderPreferences.available && (
              <p className="notice mt-3" role="status">리마인드 시스템은 데이터베이스 마이그레이션 018 적용 후 사용할 수 있습니다.</p>
            )}
            <div className="form-grid mt-3">
              <label className="kakao-check-row">
                <input
                  type="checkbox"
                  disabled={!reminderPreferences.available}
                  checked={reminderPreferences.remindersEnabled}
                  onChange={(event) => setReminderPreferences((previous) => ({ ...previous, remindersEnabled: event.target.checked }))}
                />
                <span><strong>마감 리마인드 받기</strong><small>24시간·3시간·30분 전, 마감 초과</small></span>
              </label>
              <label className="field">
                기준 시간대
                <input
                  className="input"
                  list="saida-time-zones"
                  disabled={!reminderPreferences.available}
                  value={reminderPreferences.timeZone}
                  onChange={(event) => setReminderPreferences((previous) => ({ ...previous, timeZone: event.target.value }))}
                  required
                />
                <datalist id="saida-time-zones">
                  {timeZoneOptions().map((timeZone) => <option value={timeZone} key={timeZone} />)}
                </datalist>
              </label>
            </div>
            <p className="text-sm text-stone-600 mt-2">마감 리마인드는 이 계정의 설정을 따릅니다. 예약 점검은 아직 활성화되지 않았으며, 현재는 대시보드나 알림함을 열 때 내부 알림을 점검합니다.</p>
            <ErrorNotice>{preferenceError}</ErrorNotice>
            {preferenceNotice && <p className="notice" role="status">{preferenceNotice}</p>}
            <button className="button mt-3" disabled={preferenceBusy || !reminderPreferences.available}>
              {preferenceBusy ? '저장 중…' : '알림 설정 저장'}
            </button>
          </form>
          <div className="grid-2">
            <TaskList
              icon={ClipboardList}
              title="내 업무"
              tasks={data.myTasks}
              empty="담당 업무가 없습니다."
            />
            <TaskList
              icon={Clock3}
              title="마감 임박 및 초과"
              tasks={data.tasks.filter(({ submission_state, status }) =>
                status !== 'completed' && ['deadline_soon', 'deadline_today', 'overdue'].includes(submission_state),
              )}
              empty="마감이 임박했거나 초과된 미제출 업무가 없습니다."
            />
          </div>
          <section className="card panel">
            <PanelHeader
              title="최근 알림"
              className="icon-panel-header"
              icon={<Bell className="section-icon" aria-hidden="true" strokeWidth={1.8} />}
              action={<span className="tag">읽지 않음 {data.unreadNotificationCount ?? 0}</span>}
            />
            <div className="list">
              {data.notifications.length ? (
                data.notifications.slice(0, 5).map((item) => (
                  <div className="list-row" key={item.id}>
                    <Link className="list-copy notification-link" to={notificationPath(item)} onClick={(event) => openNotification(event, item)}>
                      <strong>{item.title}</strong>
                      <small>{item.body} · {dateTime(item.created_at)}</small>
                    </Link>
                    {!item.read_at && (
                      <button className="button secondary small" disabled={Boolean(pending)} onClick={() => readNotification(item.id)}>
                        {pending === item.id ? '처리 중…' : '읽음'}
                      </button>
                    )}
                  </div>
                ))
              ) : (
                <p className="text-sm text-stone-600">알림이 없습니다.</p>
              )}
            </div>
          </section>
          <RoadmapSummary projectId={project.id} />
          <ProjectDetails project={project} data={data} />
        </div>
      )}
    </main>
  );
}

function TaskList({ title, tasks, empty, icon: Icon }) {
  return (
    <section className="card panel">
      <PanelHeader
        title={title}
        className="icon-panel-header"
        icon={<Icon className="section-icon" aria-hidden="true" strokeWidth={1.8} />}
        action={
          <Link className="text-sm font-semibold text-forest" to="/app/tasks">
            업무 목록
          </Link>
        }
      />
      <div className="list">
        {tasks.length ? (
          tasks.slice(0, 5).map((task) => (
          <div className="list-row" key={task.id}>
            <Link className="list-copy notification-link" to={`/app/tasks?task=${encodeURIComponent(task.id)}`}>
                <strong>{task.title}</strong>
                <small>{dateTime(task.due_at)}</small>
            </Link>
              <TaskSubmissionTag task={task} />
            </div>
          ))
        ) : (
          <p className="text-sm text-stone-600">{empty}</p>
        )}
      </div>
    </section>
  );
}

function DeadlineMetric({ label, value, overdue = false }) {
  return (
    <div className={`metric-card ${overdue && value > 0 ? 'metric-card--warning' : ''}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function timeZoneOptions() {
  const supported = typeof Intl.supportedValuesOf === 'function'
    ? Intl.supportedValuesOf('timeZone')
    : ['Asia/Seoul', 'Asia/Tokyo', 'Europe/London', 'America/Los_Angeles', 'America/New_York'];
  return [...new Set(['Asia/Seoul', Intl.DateTimeFormat().resolvedOptions().timeZone, ...supported])].filter(Boolean).sort();
}

function notificationPath(item) {
  if (item.related_task_id) return `/app/tasks?task=${encodeURIComponent(item.related_task_id)}`;
  if (item.related_milestone_id) return `/app/roadmap?milestone=${encodeURIComponent(item.related_milestone_id)}`;
  if (item.event_type === 'new_letter') return '/app/letters';
  return '/app';
}

function ProjectDetails({ project, data }) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  async function copyCode() {
    setCopyError('');
    try {
      await navigator.clipboard.writeText(project.inviteCode);
      setCopied(true);
    } catch (cause) {
      setCopyError(messageOf(cause));
    }
  }
  return (
    <details className="card">
      <summary className="task-summary">
        <h2 className="card-title summary-heading">
          <FolderOpen className="section-icon" aria-hidden="true" strokeWidth={1.8} />
          프로젝트 정보와 활동 기록
        </h2>
      </summary>
      <div className="stack mt-4">
        {project.description && <p>{project.description}</p>}
        {project.inviteCode && (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span>
              초대 코드 <code className="ml-1">{project.inviteCode}</code>
            </span>
            <button className="button secondary small" onClick={copyCode}>
              {copied ? '복사 완료' : '복사'}
            </button>
            <ErrorNotice>{copyError}</ErrorNotice>
          </div>
        )}
        <section>
          <h3 className="font-semibold">팀 참여 기록 · {project.memberCount}명</h3>
          {data.members.map((member) => (
            <details
              key={member.id ?? member.user_id}
              className="mt-2 rounded-lg border border-stone-200 p-3 text-sm"
            >
              <summary className="cursor-pointer">
                {member.display_name} · {projectRoles[member.role]}
              </summary>
              <p className="mt-2">
                담당 업무 {member.tasks_assigned}건 · 완료 {member.tasks_completed}건 · 제출{' '}
                {member.submissions}건 · 지각 {member.late_submissions}건 · 결정 승인{' '}
                {member.decision_approvals}건
              </p>
              {member.evidenceState === 'insufficient' && <p>확인 가능한 활동 근거가 부족합니다.</p>}
              <ul className="mt-2 text-stone-600">
                {member.taskEvidence.map((item) => (
                  <li key={item.id}>업무 · {item.title}</li>
                ))}
                {member.submissionEvidence.map((item, index) => (
                  <li key={index}>
                    제출 · {item.title} · {item.evidence} · {dateTime(item.submitted_at)}
                  </li>
                ))}
                {member.decisionEvidence.map((item, index) => (
                  <li key={index}>
                    결정 승인 · {item.title} · {dateTime(item.reviewed_at)}
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </section>
        {!!data.recordSpeakerActivity.length && (
          <section>
            <h3 className="font-semibold">저장된 기록의 화자 활동</h3>
            <p className="text-sm text-stone-600">기록의 화자명은 팀원 계정과 연결하지 않습니다.</p>
            <ul className="mt-2 text-sm">
              {data.recordSpeakerActivity.map((speaker) => (
                <li key={speaker.speaker}>
                  {speaker.speaker} · {speaker.message_count}개 · {dateTime(speaker.last_seen)} ·{' '}
                  {speaker.evidence.map(({ recordName }) => recordName).join(', ')}
                </li>
              ))}
            </ul>
          </section>
        )}
        <section>
          <div className="row">
            <h3 className="font-semibold">최근 기록과 결정</h3>
            <Link to="/app/records" className="text-sm font-semibold text-forest">
              기록 분석
            </Link>
          </div>
          <ul className="mt-2 text-sm text-stone-600">
            {data.recentRecords.map((record) => (
              <li key={`${record.source_kind}-${record.id}`}>
                {record.original_name} · {dateTime(record.created_at)}
              </li>
            ))}
            {data.recentDecisions.map((decision) => (
              <li key={decision.id}>
                승인 · {decision.title} · {dateTime(decision.reviewed_at)}
              </li>
            ))}
            {!data.recentRecords.length && !data.recentDecisions.length && (
              <li>아직 표시할 기록이 없습니다.</li>
            )}
          </ul>
        </section>
      </div>
    </details>
  );
}
