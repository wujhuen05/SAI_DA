import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, dateTime, json, messageOf } from '../api.js';
import { projectRoles, useAuth, useProjects } from '../session.js';
import { ErrorNotice, Mascot, PageHeading, PanelHeader, TaskSubmissionTag } from '../ui.jsx';

export default function Home() {
  const { user } = useAuth();
  const { currentProject: project } = useProjects();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState('');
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

  async function readNotification(id) {
    setPending(id);
    setError('');
    try {
      await api(`${endpoint}/notifications/${id}/read`, json('PATCH', {}));
      const { notifications, unreadCount } = await api(`${endpoint}/notifications`);
      setData((previous) => ({ ...previous, notifications, unreadNotificationCount: unreadCount }));
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setPending('');
    }
  }

  const total = data?.summary.total ?? 0;
  const submitted = data?.summary.submitted ?? 0;
  const submissionProgress = total ? Math.min(100, (submitted / total) * 100) : 0;

  return (
    <main className="page">
      <div className="hero home-hero">
        <div className="home-hero-copy">
          <p className="home-welcome">반가워요, {user.displayName}님!</p>
          <PageHeading
            title={project.name}
            action={
              <Link className="button" to="/app/tasks">
                업무 보기 →
              </Link>
            }
          />
        </div>
        <Mascot mood="default" className="home-mascot" />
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
          <div className="grid-2">
            <TaskList title="내 업무" tasks={data.myTasks} empty="담당 업무가 없습니다." />
            <TaskList
              title="마감 임박 및 초과"
              tasks={data.tasks.filter(({ submission_state }) =>
                ['deadline_soon', 'overdue'].includes(submission_state),
              )}
              mood="reminder-warning"
              empty="마감이 임박했거나 초과된 미제출 업무가 없습니다."
            />
          </div>
          <section className="card panel">
            <PanelHeader
              title="최근 알림"
              action={<span className="tag">읽지 않음 {data.unreadNotificationCount ?? 0}</span>}
            />
            <div className="list">
              {data.notifications.length ? (
                data.notifications.slice(0, 5).map((item) => (
                  <div className="list-row" key={item.id}>
                    <div className="list-copy">
                      <strong>{item.title}</strong>
                      <small>
                        {item.body} · {dateTime(item.created_at)}
                      </small>
                    </div>
                    {!item.read_at && (
                      <button
                        className="button secondary small"
                        disabled={Boolean(pending)}
                        onClick={() => readNotification(item.id)}
                      >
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
          <ProjectDetails project={project} data={data} />
        </div>
      )}
    </main>
  );
}

function TaskList({ title, tasks, empty, mood }) {
  return (
    <section className="card panel">
      <PanelHeader
        title={title}
        icon={mood && tasks.length > 0 ? <Mascot className="panel-mascot" mood={mood} /> : null}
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
              <div className="list-copy">
                <strong>{task.title}</strong>
                <small>{dateTime(task.due_at)}</small>
              </div>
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
        <h2 className="card-title">프로젝트 정보와 활동 기록</h2>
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
