import { useSearchParams } from 'react-router-dom';
import React, { useEffect, useRef, useState } from 'react';
import { api, dateTime, json, messageOf } from '../api.js';
import { useAuth, useProjects } from '../session.js';
import {
  EmptyState,
  ErrorNotice,
  MascotNotice,
  PageHeading,
  PanelHeader,
  TaskSubmissionTag,
} from '../ui.jsx';

const statuses = { not_started: '시작 전', in_progress: '진행 중', completed: '완료', blocked: '보류' };

export default function Tasks() {
  const [params, setParams] = useSearchParams();
  const linkedTask = params.get('task');
  const { currentProject: project } = useProjects();
  const [clock, setClock] = useState(Date.now);
  const [offset, setOffset] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  function updateTasks(list) {
    const now = Date.now();
    const serverTime = Date.parse(list[0]?.serverNow);
    setOffset(Number.isFinite(serverTime) ? serverTime - now : 0);
    setClock(now);
    setTasks(list);
  }

  const [tasks, setTasks] = useState([]);
  const [members, setMembers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [creating, setCreating] = useState(false);
  const [filter, setFilter] = useState('');
  useEffect(() => {
    if (linkedTask) setFilter('');
  }, [linkedTask]);
  const isAdmin = ['owner', 'admin'].includes(project.role);
  useEffect(() => {
    if (params.get('new') !== '1') return;
    if (isAdmin) setCreating(true);
    const next = new URLSearchParams(params);
    next.delete('new');
    setParams(next, { replace: true });
  }, [isAdmin, params, setParams]);
  const endpoint = `/api/work/projects/${project.id}/tasks`;
  const visibleTasks = filter ? tasks.filter((task) => task.status === filter) : tasks;

  async function reload() {
    updateTasks((await api(endpoint)).tasks);
  }

  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    Promise.all([api(endpoint, options), api(`/api/projects/${project.id}/members`, options)])
      .then(([result, people]) => {
        updateTasks(result.tasks);
        setMembers(people.members);
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(messageOf(cause));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [endpoint, project.id]);

  return (
    <main className="page">
      <PageHeading
        title="업무와 제출"
        subtitle="진행 상태와 결과물 제출을 확인하세요."
        action={
          isAdmin && (
            <button
              className="button"
              onClick={() => {
                setCreating(!creating);
                setNotice('');
              }}
            >
              ＋ 업무 만들기
            </button>
          )
        }
      />
      {isAdmin && creating && (
        <TaskForm
          members={members}
          endpoint={endpoint}
          close={() => setCreating(false)}
          saved={() => {
            setCreating(false);
            setNotice('업무를 만들었습니다.');
            reload().catch((cause) => setError(messageOf(cause)));
          }}
        />
      )}
      <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="업무 상태 필터">
        {[['', '전체'], ...Object.entries(statuses)].map(([value, label]) => (
          <button
            key={value}
            className={`button small ${filter === value ? '' : 'secondary'}`}
            aria-pressed={filter === value}
            onClick={() => setFilter(value)}
          >
            {label}
          </button>
        ))}
      </div>
      <ErrorNotice withMascot>{error}</ErrorNotice>
      {linkedTask && !loading && !error && !tasks.some((task) => task.id === linkedTask) && (
        <p className="notice">연결된 업무를 이 프로젝트에서 찾을 수 없어요.</p>
      )}
      {notice && (
        <div className="mb-3">
          <MascotNotice mood="good">{notice}</MascotNotice>
        </div>
      )}
      {loading ? (
        <p role="status">업무를 불러오는 중…</p>
      ) : (
        <section className="task-list" aria-label="업무 목록">
          {visibleTasks.map((task) => (
            <TaskCard
              key={task.id}
              task={task}
              highlighted={linkedTask === task.id}
              now={clock + offset}
              isAdmin={isAdmin}
              reload={reload}
            />
          ))}
          {!visibleTasks.length && !error && (
            <EmptyState
              mood="tired"
              title={filter ? '이 상태의 업무가 없어요.' : '등록된 업무가 없어요.'}
            />
          )}
        </section>
      )}
    </main>
  );
}

function TaskForm({ members, endpoint, close, saved }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    try {
      await api(
        endpoint,
        json('POST', {
          ...fields,
          assigneeId: fields.assigneeId || null,
          dueAt: new Date(fields.dueAt).toISOString(),
        }),
      );
      saved();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="card panel mb-4 grid gap-3" onSubmit={submit}>
      <PanelHeader title="새 업무" />
      <div className="form-grid">
        <label className="field">
          업무명
          <input className="input" name="title" maxLength={160} required />
        </label>
        <label className="field">
          담당자
          <select className="select" name="assigneeId">
            <option value="">미지정</option>
            {members.map((member) => (
              <option value={member.id} key={member.id}>
                {member.displayName}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          마감일
          <input className="input" type="datetime-local" name="dueAt" required />
        </label>
        <label className="field">
          설명
          <input className="input" name="description" maxLength={5000} />
        </label>
        <label className="field full">
          수행 조건
          <textarea className="textarea" name="requirements" maxLength={5000} />
        </label>
      </div>
      <ErrorNotice>{error}</ErrorNotice>
      <div className="flex gap-2">
        <button className="button" disabled={busy}>
          {busy ? '만드는 중…' : '업무 생성'}
        </button>
        <button className="button secondary" type="button" disabled={busy} onClick={close}>
          취소
        </button>
      </div>
    </form>
  );
}

function TaskCard({ task, isAdmin, reload, now, highlighted }) {
  const detailRef = useRef(null);
  useEffect(() => {
    const detail = detailRef.current;
    if (!detail || !highlighted) return;
    detail.open = true;
    detail.scrollIntoView({ block: 'center' });
    detail.querySelector('summary')?.focus({ preventScroll: true });
  }, [highlighted]);
  const submissionRef = useRef(null);
  const [expanded, setExpanded] = useState(false);
  const { user } = useAuth();
  const [history, setHistory] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const canChangeStatus = isAdmin || task.assigneeId === user.id;
  const canSubmit = canChangeStatus || !task.assigneeId;
  const endpoint = `/api/work/tasks/${task.id}`;
  const loadHistory = async () => setHistory((await api(`${endpoint}/submissions`)).submissions);

  async function run(action) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }
  function submitLink(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const url = new FormData(form).get('url');
    setNotice('');
    run(async () => {
      const { submission } = await api(`${endpoint}/submission-links`, json('POST', { url }));
      form.reset();
      setNotice(
        `${submission.is_late ? '지각 제출' : '제출 완료'} · ${dateTime(submission.submitted_at)}`,
      );
      await reload();
      if (history) await loadHistory();
    });
  }
  return (
    <article className="card task-card">
      <details ref={detailRef} onToggle={(event) => setExpanded(event.currentTarget.open)}>
        <summary className="task-summary task-row">
          <span className="task-summary-copy">
            <strong>{task.title}</strong>
            <span className="task-meta">담당 · {task.assigneeName || '미지정'}</span>
          </span>
          <span className="task-badges">
            <span
              className={`tag task-status ${{ in_progress: 'mint', completed: 'green', blocked: 'amber' }[task.status] ?? ''}`}
            >
              {statuses[task.status]}
            </span>
            <TaskSubmissionTag task={task} />
          </span>
          <span className="task-deadline">
            <span>마감 · {dateTime(task.dueAt)}</span>
            <small>{remainingTime(task.dueAt, now)}</small>
          </span>
        </summary>
        <p className="mt-4 text-sm leading-6">{task.description || '설명이 없습니다.'}</p>
        <p className="mt-2 text-sm text-stone-600">
          수행 조건 · {task.requirements || '별도 조건 없음'}
        </p>
        {canChangeStatus && (
          <label className="field mt-4 max-w-44">
            업무 진행
            <select
              className="select"
              disabled={busy}
              value={task.status}
              onChange={(event) => {
                const status = event.target.value;
                run(async () => {
                  await api(endpoint, json('PATCH', { status }));
                  await reload();
                });
              }}
            >
              {Object.entries(statuses).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="mt-4 grid gap-2">
          {canSubmit && (
            <form className="flex flex-wrap items-end gap-2" onSubmit={submitLink}>
              <label className="field min-w-0 grow">
                결과물 공유 링크
                <input
                  ref={submissionRef}
                  className="input"
                  name="url"
                  type="url"
                  placeholder="https://…"
                  required
                />
              </label>
              <button className="button" disabled={busy} aria-busy={busy}>
                {busy ? '처리 중…' : '링크 제출'}
              </button>
            </form>
          )}
          <button className="button ghost w-fit" disabled={busy} onClick={() => run(loadHistory)}>
            제출 이력{task.submissionCount > 0 ? ` (${task.submissionCount})` : ''}
          </button>
          {notice && <MascotNotice mood="good">{notice}</MascotNotice>}
          <ErrorNotice withMascot>{error}</ErrorNotice>
          {history && (
            <div className="rounded-lg bg-stone-50 p-3">
              {history.length ? (
                history.map((item) => (
                  <div className="list-row" key={item.id}>
                    <div className="list-copy">
                      <strong>
                        {item.submission_type === 'link' ? '외부 링크' : item.original_name}
                      </strong>
                      <small>
                        {item.display_name} · {dateTime(item.submitted_at)} ·{' '}
                        {item.is_late ? '지각 제출' : '정시 제출'}
                      </small>
                    </div>
                    {item.submission_type === 'link' ? (
                      <a
                        className="text-sm text-forest underline"
                        href={item.original_name}
                        target="_blank"
                        rel="noreferrer"
                      >
                        열기
                      </a>
                    ) : (
                      <a
                        className="text-sm text-forest underline"
                        href={`/api/work/submissions/${item.id}/download`}
                      >
                        다운로드
                      </a>
                    )}
                  </div>
                ))
              ) : (
                <p className="text-sm text-stone-600">제출 이력이 없습니다.</p>
              )}
            </div>
          )}
        </div>
      </details>
      {canSubmit && !expanded && (
        <button
          type="button"
          className="button secondary small mt-3"
          onClick={() => {
            detailRef.current.open = true;
            submissionRef.current?.focus();
          }}
        >
          제출 열기
        </button>
      )}
    </article>
  );
}

function remainingTime(dueAt, now) {
  if (!dueAt) return '마감일 미정';
  const remaining = Date.parse(dueAt) - now;
  if (!Number.isFinite(remaining)) return '마감일 미정';
  if (remaining <= 0) return '마감 지남';
  const minutes = Math.ceil(remaining / 60_000);
  const hours = Math.floor(minutes / 60);
  if (hours >= 24) return `${Math.floor(hours / 24)}일 ${hours % 24}시간 남음`;
  if (hours) return `${hours}시간 ${minutes % 60}분 남음`;
  return `${minutes}분 남음`;
}
