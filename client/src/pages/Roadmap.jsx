import React, { useEffect, useRef, useState } from 'react';
import { Check, Circle, Play, TriangleAlert } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, dateTime, json, messageOf } from '../api.js';
import { useProjects } from '../session.js';
import {
  EmptyState,
  ErrorNotice,
  MascotNotice,
  PageHeading,
  PanelHeader,
  TaskSubmissionTag,
} from '../ui.jsx';

const statusLabels = { planned: '예정', in_progress: '진행 중', completed: '완료', delayed: '지연' };
const taskLabels = {
  not_started: '시작 전',
  in_progress: '진행 중',
  completed: '완료',
  blocked: '보류',
};
const statusIcons = { planned: Circle, in_progress: Play, completed: Check, delayed: TriangleAlert };
const historyLabels = {
  created: '생성',
  updated: '수정',
  completed: '완료 확인',
  auto_completed: '자동 완료',
  deleted: '삭제',
};
const seoulInput = (value) =>
  value ? new Date(Date.parse(value) + 9 * 3_600_000).toISOString().slice(0, 16) : '';

function RoadmapProgress({ summary }) {
  return (
    <div className="roadmap-progress">
      <div className="row">
        <strong>프로젝트 진행률</strong>
        <strong>{summary.progress}%</strong>
      </div>
      <progress max="100" value={summary.progress} aria-label="프로젝트 진행률" />
      <small>
        {summary.total
          ? `마일스톤 ${summary.completed} / ${summary.total} 완료`
          : '등록된 마일스톤이 없습니다.'}
      </small>
    </div>
  );
}

export function RoadmapSummary({ projectId }) {
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    api(`/api/projects/${projectId}/roadmap?summary=1`, { signal: controller.signal })
      .then((result) => setSummary(result.summary))
      .catch((cause) => {
        if (!controller.signal.aborted) setError(messageOf(cause));
      });
    return () => controller.abort();
  }, [projectId]);
  function link(item) {
    return (
      <Link className="roadmap-summary-link" to={`/app/roadmap?milestone=${item.id}`}>
        {item.title}
      </Link>
    );
  }
  return (
    <section className="card panel">
      <PanelHeader
        title="프로젝트 로드맵"
        action={
          <Link className="button secondary small" to="/app/roadmap">
            전체 로드맵 보기
          </Link>
        }
      />
      <div className="roadmap-home mt-4">
        <ErrorNotice>{error}</ErrorNotice>
        {!summary && !error && (
          <p role="status" className="text-sm">
            로드맵을 불러오는 중…
          </p>
        )}
        {summary && (
          <>
            <RoadmapProgress summary={summary} />
            {summary.total > 0 && (
              <dl className="roadmap-summary">
                <div>
                  <dt>진행 중 {summary.currentCount}개</dt>
                  <dd>
                    {summary.current.length
                      ? summary.current.map((item) => <span key={item.id}>{link(item)}</span>)
                      : '진행 중인 일정 없음'}
                  </dd>
                </div>
                <div>
                  <dt>다음 주요 일정</dt>
                  <dd>
                    {summary.next ? (
                      <>
                        {link(summary.next)}
                        <small>{dateTime(summary.next.start_at || summary.next.due_at)}</small>
                      </>
                    ) : (
                      '예정된 일정 없음'
                    )}
                  </dd>
                </div>
                <div>
                  <dt>가까운 목표 마감</dt>
                  <dd>
                    {summary.nearest ? (
                      <>
                        {link(summary.nearest)}
                        <small>{dateTime(summary.nearest.due_at)}</small>
                      </>
                    ) : (
                      '남은 목표 마감 없음'
                    )}
                  </dd>
                </div>
                <div>
                  <dt>지연 {summary.delayedCount}개</dt>
                  <dd>
                    {summary.delayed.length
                      ? summary.delayed.map((item) => <span key={item.id}>{link(item)}</span>)
                      : '지연된 일정 없음'}
                  </dd>
                </div>
              </dl>
            )}
          </>
        )}
      </div>
    </section>
  );
}

export default function Roadmap() {
  const { currentProject: project } = useProjects();
  const [params] = useSearchParams();
  const highlight = params.get('milestone');
  const endpoint = `/api/projects/${project.id}/roadmap`;
  const isAdmin = ['owner', 'admin'].includes(project.role);
  const [data, setData] = useState(null);
  const [options, setOptions] = useState(null);
  const [editor, setEditor] = useState(null);
  const [error, setError] = useState('');
  const [optionError, setOptionError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const editorRef = useRef(null);
  useEffect(() => {
    if (editor) editorRef.current?.scrollIntoView({ block: 'start' });
  }, [editor]);

  async function reload() {
    setData(await api(endpoint));
  }

  useEffect(() => {
    const controller = new AbortController();
    api(endpoint, { signal: controller.signal })
      .then(setData)
      .catch((cause) => {
        if (!controller.signal.aborted) setError(messageOf(cause));
      });
    return () => controller.abort();
  }, [endpoint]);

  const linkedTo = new Map(
    (data?.milestones || []).flatMap((milestone) =>
      milestone.tasks.map(({ task_id }) => [task_id, milestone.id]),
    ),
  );

  async function begin(item) {
    setEditor(item || {});
    setOptions(null);
    setOptionError('');
    try {
      const [tasks, people] = await Promise.all([
        api(`/api/work/projects/${project.id}/tasks`),
        api(`/api/projects/${project.id}/members`),
      ]);
      setOptions({ tasks: tasks.tasks, members: people.members });
    } catch (cause) {
      setOptionError(messageOf(cause));
    }
  }

  async function mutate(item, method, value, success) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api(
        item?.id ? `${endpoint}/${item.id}` : endpoint,
        json(method, {
          ...value,
          ...(item?.id ? { revision: item.revision } : {}),
        }),
      );
      setEditor(null);
      setNotice(success);
      await reload();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="page">
      <PageHeading
        title="프로젝트 로드맵"
        subtitle={project.name}
        action={
          isAdmin && (
            <button
              className="button"
              disabled={Boolean(editor) || busy || !data}
              onClick={() => begin(null)}
            >
              ＋ 마일스톤 추가
            </button>
          )
        }
      />
      <div className="stack">
        <ErrorNotice withMascot>{error}</ErrorNotice>
        {error && !busy && (
          <button
            className="button secondary w-fit"
            onClick={() => {
              setError('');
              reload().catch((cause) => setError(messageOf(cause)));
            }}
          >
            로드맵 새로고침
          </button>
        )}
        {notice && <MascotNotice mood="good">{notice}</MascotNotice>}
        {data && (
          <section className="card">
            <RoadmapProgress summary={data.summary} />
          </section>
        )}
        {editor && (
          <section ref={editorRef} className="card panel quest-editor">
            <PanelHeader title={editor.id ? '마일스톤 편집' : '마일스톤 추가'} />
            {options ? (
              <MilestoneForm
                key={editor.id || 'new'}
                item={editor}
                options={options}
                linkedTo={linkedTo}
                busy={busy}
                onCancel={() => setEditor(null)}
                onSave={(value) =>
                  mutate(editor, editor.id ? 'PATCH' : 'POST', value, '마일스톤을 저장했어요.')
                }
              />
            ) : (
              <div className="mt-4">
                <ErrorNotice>{optionError}</ErrorNotice>
                {!optionError && <p role="status">팀원과 업무를 불러오는 중…</p>}
                <button className="button ghost mt-2" onClick={() => setEditor(null)}>
                  취소
                </button>
              </div>
            )}
          </section>
        )}
        {data?.milestones.length ? (
          <ol className="quest-list">
            {data.milestones.map((item, index) => (
              <Quest
                key={item.id}
                item={item}
                index={index}
                endpoint={endpoint}
                highlighted={highlight === item.id}
                canManage={isAdmin && !editor}
                busy={busy}
                edit={() => begin(item)}
                complete={() =>
                  mutate(item, 'PATCH', { status: 'completed' }, '마일스톤 완료를 기록했어요.')
                }
                remove={() =>
                  mutate(
                    item,
                    'DELETE',
                    {},
                    '마일스톤을 삭제했어요. 연결됐던 업무는 그대로 남아 있어요.',
                  )
                }
              />
            ))}
          </ol>
        ) : (
          data && (
            <EmptyState title="아직 프로젝트 로드맵이 없어요.">
              중요한 일정을 등록하고 팀원들과 함께 진행 상황을 확인해 보세요.
            </EmptyState>
          )
        )}
        {!data && !error && <p role="status">로드맵을 불러오는 중…</p>}
      </div>
    </main>
  );
}

function Quest({ item, index, highlighted, canManage, busy, edit, complete, remove, endpoint }) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [history, setHistory] = useState(null);
  const [historyError, setHistoryError] = useState('');
  const card = useRef(null);
  useEffect(() => {
    if (highlighted && card.current) {
      card.current.open = true;
      card.current.scrollIntoView({ block: 'center' });
      card.current.querySelector('summary')?.focus({ preventScroll: true });
    }
  }, [highlighted]);
  const Icon = statusIcons[item.effectiveStatus];

  async function loadHistory() {
    setHistoryError('');
    try {
      const result = await api(`${endpoint}/${item.id}/history`);
      setHistory(result.history);
    } catch (cause) {
      setHistoryError(messageOf(cause));
    }
  }

  return (
    <li className="quest-row" data-status={item.effectiveStatus}>
      <span key={item.effectiveStatus} className="quest-marker">
        <Icon size={16} aria-hidden="true" />
      </span>
      <details className="card quest-card" ref={card}>
        <summary className="task-summary quest-summary">
          <span className="quest-title">
            <small>QUEST {String(index + 1).padStart(2, '0')}</small>
            <strong>{item.title}</strong>
          </span>
          <span
            className={`tag quest-status ${item.effectiveStatus === 'delayed' ? 'amber' : item.effectiveStatus === 'completed' ? 'green' : ''}`}
          >
            {statusLabels[item.effectiveStatus]}
          </span>
          <span className="quest-date">목표 마감 · {dateTime(item.due_at)}</span>
        </summary>
        <div className="quest-detail">
          {item.description && <p className="whitespace-pre-wrap">{item.description}</p>}
          <dl className="quest-facts">
            <div>
              <dt>시작</dt>
              <dd>{item.start_at ? dateTime(item.start_at) : '미정'}</dd>
            </div>
            <div>
              <dt>담당</dt>
              <dd>{item.assignee_name || '미지정'}</dd>
            </div>
            <div>
              <dt>실제 완료</dt>
              <dd>{item.completed_at ? dateTime(item.completed_at) : '미완료'}</dd>
            </div>
            <div>
              <dt>완료 방식</dt>
              <dd>{item.completion_mode === 'automatic' ? '조건 충족 시 자동 완료' : '관리자 확인'}</dd>
            </div>
          </dl>
          <div className="row">
            <h3 className="card-title">연결 업무</h3>
            <span className="tag">
              {item.requiredCount
                ? `필수 조건 ${item.satisfiedCount} / ${item.requiredCount} 충족`
                : '필수 업무 없음'}
            </span>
          </div>
          {!item.tasks.length && <p className="text-sm text-stone-600">연결된 업무가 없습니다.</p>}
          {!!item.tasks.length && (
            <ul className="quest-tasks">
              {item.tasks.map((task) => (
                <li key={task.task_id}>
                  <div>
                    <Link to={`/app/tasks?task=${task.task_id}`} className="roadmap-summary-link">
                      {task.title}
                    </Link>
                    <small>
                      {task.assignee_name || '담당자 미지정'} · 업무 마감 {dateTime(task.due_at)}
                    </small>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    <span className="tag">업무 {taskLabels[task.status]}</span>
                    <TaskSubmissionTag task={task} />
                    <span className="tag">
                      {task.required
                        ? task.submission_required
                          ? '필수 · 제출 필요'
                          : '필수 · 제출 조건 없음'
                        : '선택 업무'}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {item.status !== 'completed' && (
            <p className="text-sm text-stone-600">
              {item.completionReady
                ? '완료 확인 가능'
                : '필수 업무의 완료와 지정된 제출 조건을 먼저 확인해 주세요.'}
              {item.completion_mode === 'automatic' &&
                !item.requiredCount &&
                ' 필수 업무가 없으면 관리자 확인으로 완료합니다.'}
            </p>
          )}
          <details
            className="quest-history"
            onToggle={(event) => {
              if (event.currentTarget.open) loadHistory();
            }}
          >
            <summary>생성 및 수정 이력</summary>
            <p className="mt-2 text-sm">
              생성 · {item.creator_name || '계정 정보 없음'} · {dateTime(item.created_at)}
            </p>
            <p className="text-sm">
              최근 수정 ·{' '}
              {item.editor_name ||
                (item.completion_mode === 'automatic' && item.status === 'completed'
                  ? '시스템'
                  : '계정 정보 없음')}{' '}
              · {dateTime(item.updated_at)}
            </p>
            <ErrorNotice>{historyError}</ErrorNotice>
            {history && (
              <ul className="mt-2 text-sm">
                {history.map((entry) => (
                  <li key={entry.id} className="py-1">
                    {historyLabels[entry.action]} ·{' '}
                    {entry.actor_name ||
                      (entry.action === 'auto_completed' ? '시스템' : '계정 정보 없음')}{' '}
                    · {dateTime(entry.created_at)}
                    <small className="block text-stone-600">
                      {entry.snapshot.milestone.title} · 목표 마감{' '}
                      {dateTime(entry.snapshot.milestone.due_at)} · 연결 업무{' '}
                      {entry.snapshot.tasks.length}개
                    </small>
                  </li>
                ))}
              </ul>
            )}
          </details>
          {canManage && (
            <div className="flex flex-wrap gap-2">
              <button className="button secondary small" disabled={busy} onClick={edit}>
                편집
              </button>
              {item.status !== 'completed' && (
                <button
                  className="button small"
                  disabled={busy || !item.completionReady}
                  onClick={complete}
                >
                  완료 확인
                </button>
              )}
              {confirmDelete ? (
                <>
                  <button className="button secondary small" disabled={busy} onClick={remove}>
                    삭제 확인
                  </button>
                  <button
                    className="button ghost small"
                    disabled={busy}
                    onClick={() => setConfirmDelete(false)}
                  >
                    취소
                  </button>
                </>
              ) : (
                <button
                  className="button ghost small"
                  disabled={busy}
                  onClick={() => setConfirmDelete(true)}
                >
                  마일스톤 삭제
                </button>
              )}
            </div>
          )}
          {confirmDelete && canManage && (
            <p className="text-sm">마일스톤을 삭제합니다. 연결된 업무와 제출 기록은 보존됩니다.</p>
          )}
        </div>
      </details>
    </li>
  );
}

function MilestoneForm({ item, options, linkedTo, onSave, onCancel, busy }) {
  const [links, setLinks] = useState(() =>
    Object.fromEntries(
      (item.tasks || []).map((task) => [
        task.task_id,
        { id: task.task_id, required: task.required, submissionRequired: task.submission_required },
      ]),
    ),
  );
  const [error, setError] = useState('');

  function setLink(id, value) {
    setLinks((previous) => {
      const next = { ...previous };
      if (value) next[id] = { ...next[id], ...value, id };
      else delete next[id];
      return next;
    });
  }

  function submit(event) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    if (fields.start && fields.start > fields.due) {
      setError('시작은 목표 마감보다 늦을 수 없습니다.');
      return;
    }
    setError('');
    onSave({
      title: fields.title,
      description: fields.description,
      status: fields.status,
      dueAt: item.due_at && fields.due === seoulInput(item.due_at) ? item.due_at : `${fields.due}+09:00`,
      startAt:
        fields.start === seoulInput(item.start_at)
          ? (item.start_at ?? null)
          : fields.start
            ? `${fields.start}+09:00`
            : null,
      assigneeId: fields.assigneeId || null,
      completionMode: fields.completionMode,
      order: fields.order ? Number(fields.order) : null,
      tasks: Object.values(links),
    });
  }

  return (
    <form className="mt-4 stack" onSubmit={submit}>
      <fieldset className="form-grid" disabled={busy}>
        <label className="field full">
          이름
          <input className="input" name="title" required maxLength={160} defaultValue={item.title} />
        </label>
        <label className="field">
          목표 마감 (한국 시간)
          <input
            className="input"
            type="datetime-local"
            name="due"
            required
            defaultValue={seoulInput(item.due_at)}
          />
        </label>
        <label className="field">
          시작 (선택, 한국 시간)
          <input
            className="input"
            type="datetime-local"
            name="start"
            defaultValue={seoulInput(item.start_at)}
          />
        </label>
        <label className="field">
          담당자
          <select className="select" name="assigneeId" defaultValue={item.assignee_id || ''}>
            <option value="">미지정</option>
            {options.members.map((member) => (
              <option key={member.id} value={member.id}>
                {member.displayName}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          순서
          <input
            className="input"
            type="number"
            min="1"
            max="1000000"
            name="order"
            defaultValue={item.sort_order}
            placeholder="비워 두면 마지막에 추가"
          />
        </label>
        <label className="field">
          진행 상태
          <select className="select" name="status" defaultValue={item.status || 'planned'}>
            <option value="planned">예정</option>
            <option value="in_progress">진행 중</option>
            {item.status === 'completed' && <option value="completed">완료</option>}
          </select>
        </label>
        <label className="field">
          완료 방식
          <select
            className="select"
            name="completionMode"
            defaultValue={item.completion_mode || 'manual'}
          >
            <option value="manual">관리자 확인</option>
            <option value="automatic">필수 조건 충족 시 자동 완료</option>
          </select>
        </label>
        <label className="field full">
          설명 (선택)
          <textarea
            className="textarea"
            name="description"
            maxLength={5000}
            defaultValue={item.description}
          />
        </label>
      </fieldset>
      <details className="quest-history">
        <summary>업무 연결 ({Object.keys(links).length}개)</summary>
        <p className="mt-2 text-sm text-stone-600">
          업무는 한 마일스톤에 연결할 수 있습니다. 제출이 필요한 필수 업무는 파일이나 링크가 제출되어야
          합니다. 지각 제출도 집계합니다.
        </p>
        <fieldset disabled={busy} className="quest-link-picker">
          {options.tasks.length ? (
            options.tasks.map((task) => {
              const link = links[task.id];
              const unavailable = linkedTo.has(task.id) && linkedTo.get(task.id) !== item.id;
              return (
                <div key={task.id}>
                  <label className="quest-check">
                    <input
                      type="checkbox"
                      disabled={unavailable}
                      checked={Boolean(link)}
                      onChange={(event) =>
                        setLink(
                          task.id,
                          event.target.checked ? { required: true, submissionRequired: false } : null,
                        )
                      }
                    />
                    <span>
                      {task.title}
                      {unavailable && <small className="block">다른 마일스톤에 연결됨</small>}
                    </span>
                  </label>
                  {link && (
                    <div className="quest-options">
                      <label className="quest-check">
                        <input
                          type="checkbox"
                          checked={link.required}
                          onChange={(event) =>
                            setLink(task.id, {
                              required: event.target.checked,
                              submissionRequired: event.target.checked && link.submissionRequired,
                            })
                          }
                        />
                        필수
                      </label>
                      <label className="quest-check">
                        <input
                          type="checkbox"
                          disabled={!link.required}
                          checked={link.submissionRequired}
                          onChange={(event) =>
                            setLink(task.id, { submissionRequired: event.target.checked })
                          }
                        />
                        제출 필요
                      </label>
                    </div>
                  )}
                </div>
              );
            })
          ) : (
            <p className="py-2 text-sm">연결할 업무가 없습니다.</p>
          )}
        </fieldset>
      </details>
      <ErrorNotice>{error}</ErrorNotice>
      <div className="flex flex-wrap gap-2">
        <button className="button" disabled={busy}>
          {busy ? '저장 중…' : '마일스톤 저장'}
        </button>
        <button className="button secondary" type="button" disabled={busy} onClick={onCancel}>
          취소
        </button>
      </div>
    </form>
  );
}
