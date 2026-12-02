import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, asLocalInput, dateTime, json, messageOf } from '../api.js';
import { useProjects } from '../session.js';
import { Mascot, MascotNotice, PageHeading, PanelHeader, StepTrail, ErrorNotice } from '../ui.jsx';

export default function RecordsPage() {
  const { currentProject } = useProjects();
  return <ProjectRecords key={currentProject?.id} currentProject={currentProject} />;
}

function ProjectRecords({ currentProject }) {
  const fileSelection = useRef(0);
  const fileInput = useRef(null);
  const [storedRecords, setStoredRecords] = useState([]);
  const [drafts, setDrafts] = useState([]);
  const [draft, setDraft] = useState(null);
  const [file, setFile] = useState(null);
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(null);
  const [comparisons, setComparisons] = useState([]);
  const [members, setMembers] = useState([]);
  const [availability, setAvailability] = useState(null);
  const [quote, setQuote] = useState(null);
  const [externalConsent, setExternalConsent] = useState(false);
  const endpoint = `/api/work/projects/${currentProject?.id}/record-analysis`;
  const [historyDiff, setHistoryDiff] = useState(null);
  async function load() {
    if (!currentProject) return;
    setLoading(true);
    setError('');
    try {
      const [list, memberData, stored, status] = await Promise.all([
        api(`/api/work/projects/${currentProject.id}/analysis-drafts`),
        api(`/api/projects/${currentProject.id}/members`),
        api(`/api/work/projects/${currentProject.id}/records`),
        api(endpoint),
      ]);
      setAvailability(status);
      setDrafts(list.drafts);
      setMembers(memberData.members);
      setStoredRecords(stored.records);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    setDraft(null);
    setDrafts([]);
    setComparisons([]);
    load();
  }, [currentProject?.id]);
  async function chooseFile(next) {
    const selection = ++fileSelection.current;
    setError('');
    setNotice(null);
    setFile(null);
    setText('');
    setQuote(null);
    setExternalConsent(false);
    if (!next) return;
    if (!/\.(txt|md|csv)$/i.test(next.name)) {
      setError('TXT·MD·CSV 파일을 선택해 주세요.');
      return;
    }
    if (next.size > (availability?.maxSourceBytes ?? 96 * 1024)) {
      setError('분석 파일은 UTF-8 96KiB 이하여야 합니다.');
      return;
    }
    try {
      const content = new TextDecoder('utf-8', { fatal: true }).decode(await next.arrayBuffer());
      if (selection !== fileSelection.current) return;
      setText(content);
      setFile(next);
    } catch (cause) {
      if (selection === fileSelection.current) {
        setError(cause instanceof TypeError
          ? '파일을 UTF-8로 저장한 뒤 다시 선택해 주세요.'
          : messageOf(cause));
      }
    }
  }
  function showSuccess(title, text) {
    setNotice((previous) => ({ title, text, revision: (previous?.revision ?? 0) + 1 }));
  }

  async function estimate() {
    setBusy(true);
    setError('');
    setQuote(null);
    setExternalConsent(false);
    try {
      setQuote(await api(`${endpoint}/estimate`, json('POST', { originalName: file.name, text })));
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }

  async function analyze(event) {
    event.preventDefault();
    if (!file || !text.trim() || !quote || !externalConsent || !availability?.available) return;
    setBusy(true);
    setAnalyzing(true);
    setNotice(null);
    setError('');
    try {
      const result = await api(
        endpoint,
        json('POST', { originalName: file.name, text, externalConsent, confirmation: quote.confirmation }),
      );
      setDraft(result.draft);
      showSuccess('기록 분석을 마쳤어요.', result.notice);
      setAnalyzing(false);
      setFile(null);
      setText('');
      setQuote(null);
      setExternalConsent(false);
      setHistoryDiff(null);
      if (fileInput.current) fileInput.current.value = '';
      await load();
      setComparisons([]);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setAnalyzing(false);
      setBusy(false);
    }
  }
  async function openDraft(id) {
    setBusy(true);
    setError('');
    try {
      const { draft: loaded } = await api(`/api/work/analysis-drafts/${id}`);
      setDraft(loaded);
      setComparisons([]);
      setHistoryDiff(null);
      setNotice(null);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }
  async function compareTasks() {
    if (!draft) return;
    setBusy(true);
    setError('');
    try {
      const result = await api(
        `/api/work/analysis-drafts/${draft.id}/task-comparisons`,
        json('POST', {}),
      );
      setComparisons(result.reviews);
      setNotice({ text: result.notice });
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }
  async function loadDiff() {
    if (!draft) return;
    try {
      setHistoryDiff(await api(`/api/work/analysis-drafts/${draft.id}/history-diff`));
    } catch (cause) {
      setError(messageOf(cause));
    }
  }
  async function updateDraft(next) {
    setDraft(next);
    setComparisons([]);
    await load();
  }
  return (
    <main className="page">
      <PageHeading
        title="기록 분석"
        subtitle="회의와 대화 기록에서 업무 후보와 결정 사항을 찾아 근거와 함께 검토합니다."
      />
      <div className="stack">
        <StepTrail
          label="기록 분석 단계"
          steps={['파일 선택', '미리보기·분석', '결과 검토']}
          current={file ? 1 : draft ? 2 : 0}
        />
        <section className="card panel">
          <PanelHeader
            title="협업 기록 추가"
            description="UTF-8 TXT·MD·카카오톡 CSV 최대 96KiB. 업로드 전에 연락처 등 불필요한 개인정보를 미리보기에서 지워 주세요."
            icon={
              !draft && !analyzing ? <Mascot className="panel-mascot" mood="thinking-confused" /> : null
            }
            action={<span className="tag">{availability?.available ? "OpenAI" : "OpenAI 비활성"}</span>}
          />
          <form className="mt-4 grid gap-3" onSubmit={analyze}>
            <div className="record-picker">
              <input
                className="sr-only"
                type="file"
                ref={fileInput}
                tabIndex={-1}
                aria-label="TXT·MD·CSV 파일"
                disabled={busy}
                accept=".txt,.md,.csv,text/plain,text/markdown,text/csv"
                onChange={(event) => chooseFile(event.target.files?.[0])}
              />
              <button
                className="button secondary"
                type="button"
                disabled={busy}
                onClick={() => fileInput.current?.click()}
              >
                파일 선택
              </button>
              <span className="text-sm text-stone-600" role="status">
                {file ? `${file.name} · ${(file.size / 1024).toFixed(1)} KB` : '선택한 파일 없음'}
              </span>
            </div>
            {file && (
              <>
                <label className="field">
                  원문 미리보기
                  <textarea
                    className="textarea min-h-40 font-mono text-xs"
                    value={text}
                    disabled={busy}
                    onChange={(event) => {
                      setText(event.target.value);
                      setQuote(null);
                      setExternalConsent(false);
                    }}
                  />
                </label>
                <p className="text-xs text-stone-600">
                  {(new TextEncoder().encode(text).length / 1024).toFixed(1)} / 96 KiB
                </p>
                <button type="button" className="button secondary w-fit" disabled={busy || !text.trim()} onClick={estimate}>
                  예상 요청 횟수와 비용 확인
                </button>
                {quote && (
                  <div className="grid gap-2">
                    <p className="notice">
                      {quote.requests}회 요청 · 보수적으로 추산한 API 비용 US$ {quote.estimatedUsd.toFixed(3)}.
                      실제 청구액은 토큰 사용량과 적용 요금에 따라 달라집니다.
                    </p>
                    <label className="flex items-start gap-2 text-sm">
                      <input type="checkbox" checked={externalConsent}
                        disabled={busy || !availability?.available}
                        onChange={(event) => setExternalConsent(event.target.checked)} />
                      예상 비용을 확인했으며 분석을 위해 위 원문을 OpenAI에 전송하는 데 동의합니다.
                    </label>
                  </div>
                )}
                {availability?.message && <p className="text-sm text-stone-600">{availability.message}</p>}
                <button className="button w-fit" disabled={busy || !quote || !externalConsent || !availability?.available}>
                  {analyzing ? '분석 중…' : 'OpenAI로 분석'}
                </button>
              </>
            )}
          </form>
        </section>
        {error && <ErrorNotice withMascot>{error}</ErrorNotice>}
        {analyzing ? (
          <MascotNotice mood="thinking-confused">기록을 분석하고 있어요.</MascotNotice>
        ) : notice?.title ? (
          <MascotNotice key={notice.revision} mood="good">
            <strong>{notice.title}</strong>
            {notice.text && <p>{notice.text}</p>}
          </MascotNotice>
        ) : notice?.text ? (
          <p className="notice" role="status">
            {notice.text}
          </p>
        ) : null}
        {draft && (
          <DraftReview
            key={draft.id}
            draft={draft}
            setDraft={updateDraft}
            onApproved={showSuccess}
            members={members}
            comparisons={comparisons}
            setComparisons={setComparisons}
            compareTasks={compareTasks}
            loadDiff={loadDiff}
            historyDiff={historyDiff}
            busy={busy}
            canApprove={['owner', 'admin'].includes(currentProject.role)}
          />
        )}
        <div className="grid-2">
          <section className="card panel">
            <PanelHeader
              title="이 프로젝트의 분석 기록"
              action={
                <button className="button ghost small" onClick={load}>
                  새로고침
                </button>
              }
            />
            {loading ? (
              <p className="mt-4 text-sm text-stone-500">불러오는 중…</p>
            ) : drafts.length ? (
              <div className="list record-archive">
                {drafts.map((item) => (
                  <button
                    key={item.id}
                    disabled={busy}
                    onClick={() => openDraft(item.id)}
                    aria-pressed={draft?.id === item.id}
                    className={`project-choice record-entry ${draft?.id === item.id ? 'selected' : ''}`}
                  >
                    <span className="project-mark">기</span>
                    <span className="text-left">
                      <strong>{item.original_name}</strong>
                      <small>
                        {dateTime(item.created_at)} · {item.mode_label} · {item.item_count}개 항목
                      </small>
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="mt-4 text-sm text-stone-500">분석 기록이 없습니다.</p>
            )}
          </section>
          <details className="card">
            <summary className="task-summary">
              <strong>기존 저장 기록</strong>
            </summary>
            <ul className="mt-3 text-sm">
              {storedRecords.length ? (
                storedRecords.map((record) => (
                  <li key={record.id} className="py-2">
                    {record.original_name} · {dateTime(record.created_at)}{' '}
                    <span className="tag">{record.retention_state || record.status}</span>
                  </li>
                ))
              ) : (
                <li>기존 저장 기록이 없습니다.</li>
              )}
            </ul>
          </details>
        </div>
      </div>
    </main>
  );
}
function DraftReview({
  draft,
  setDraft,
  onApproved,
  members,
  comparisons,
  setComparisons,
  compareTasks,
  loadDiff,
  historyDiff,
  busy,
  canApprove,
}) {
  return (
    <section className="card panel">
      <PanelHeader
        title={draft.original_name}
        description={`${draft.mode_label} · ${draft.source_kind === 'kakao' ? '카카오톡 대화' : '회의록'}${draft.duplicate_message_count ? ` · 중복 메시지 ${draft.duplicate_message_count}개 제외` : ''}`}
        action={
          <div className="flex flex-wrap gap-2">
            <button className="button secondary small" onClick={loadDiff}>
              이전 기록과 비교
            </button>
          </div>
        }
      />
      {draft.mode === 'openai' && (
        <section className="mt-4 grid gap-2">
          <h3 className="card-title">회의 요약</h3>
          <p className="whitespace-pre-wrap">{draft.summary || '요약할 회의 내용이 없습니다.'}</p>
          <div className="flex flex-wrap gap-2">
            <span className="tag">업무 {draft.items.filter((item) => item.category === 'task').length}</span>
            <span className="tag">결정 {draft.items.filter((item) => item.category === 'decision').length}</span>
            <span className="tag amber">확인 필요 {draft.items.filter((item) =>
              item.category === 'verification' || item.category === 'unresolved' || item.uncertainty
              || (item.category === 'task' && (item.analysis_metadata?.agreement !== 'confirmed' || !item.due_at
                || !item.analysis_metadata?.matches?.length || item.analysis_metadata.matches.some((match) => match.status !== 'exact'))),
            ).length}</span>
          </div>
          <Evidence evidence={draft.summary_evidence} />
        </section>
      )}
      {historyDiff && (
        <section className="mt-4 grid gap-2">
          <p className="notice">{historyDiff.notice}</p>
          {historyDiff.previousDraft && (
            <p className="text-sm">이전 파일 · {historyDiff.previousDraft.original_name}</p>
          )}
          {historyDiff.changes.map((change) => (
            <article key={change.itemId} className="rounded-lg border border-stone-200 p-3 text-sm">
              <strong>{change.title}</strong>{' '}
              <span className="tag">
                {{ new: '새 항목', changed: '변경 가능성', similar: '유사' }[change.classification]}
              </span>
              {change.uncertain && <span className="tag amber">확인 필요</span>}
              {change.previous && (
                <p className="mt-2">이전 · {change.previous.details || change.previous.title}</p>
              )}
              <p className="mt-1">현재 · {change.details || change.title}</p>
            </article>
          ))}
        </section>
      )}
      <div className="mt-5 grid gap-4">
        {[...draft.items.filter((item) => item.category === 'task'), ...draft.items.filter((item) => item.category !== 'task')].map((item) => (
          <AnalysisItem
            key={item.id}
            item={item}
            draftId={draft.id}
            members={members}
            canApprove={canApprove}
            onSaved={(next, approved) => {
              if (approved) onApproved('항목을 승인했습니다.');
              return setDraft(next);
            }}
          />
        ))}
      </div>
      {draft.items.some((item) => item.category === 'task') && (
        <button className="button small mt-5" disabled={busy} onClick={compareTasks}>
          기존 업무와 비교하고 반영
        </button>
      )}
      {comparisons.length > 0 && (
        <div className="mt-6 border-t border-stone-200 pt-5">
          <p className="notice mb-4">
            비교할 업무를 펼쳐 신규 생성 또는 기존 업무 수정을 선택하세요. 프로젝트 관리자가 승인하면 반영됩니다.
          </p>
          <div className="grid gap-4">
            {comparisons.map((reviewItem) => (
              <ComparisonCard
                key={reviewItem.item.id}
                reviewItem={reviewItem}
                draftId={draft.id}
                members={members}
                canApprove={canApprove}
                onApplied={async (action) => {
                  if (action !== 'ignore') onApproved('승인한 업무 변경을 반영했습니다.');

                  const { draft: refreshed } = await api(`/api/work/analysis-drafts/${draft.id}`);
                  setDraft(refreshed);
                  const { reviews } = await api(
                    `/api/work/analysis-drafts/${draft.id}/task-comparisons`,
                    json('POST', {}),
                  );
                  setComparisons(reviews);
                }}
              />
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
function Evidence({ evidence, title = '원문 근거' }) {
  if (!evidence?.length) return null;
  return (
    <details className="rounded-lg bg-stone-50 p-3 text-sm">
      <summary className="cursor-pointer font-semibold">{title}</summary>
      {evidence.map((ref, index) => (
        <blockquote key={index} className="mt-2 border-l-2 border-green-500 pl-3 whitespace-pre-wrap">
          <small className="block text-stone-600">
            {[ref.lineNumber && `줄 ${ref.lineNumber}`, ref.speaker, ref.occurredAt && dateTime(ref.occurredAt)].filter(Boolean).join(' · ')}
          </small>
          {ref.excerpt}
        </blockquote>
      ))}
    </details>
  );
}

function hasDateOnly(item) {
  return item.analysis_metadata?.datePrecision === 'date' && item.due_at
    && Date.parse(item.due_at) === Date.parse(item.analysis_metadata.resolvedAt);
}

function analysisDate(item) {
  if (!item.due_at) return '마감일 확인 필요';
  if (hasDateOnly(item)) {
    return new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'medium' }).format(new Date(item.due_at))
      + ' · 시각 확인 필요';
  }
  return dateTime(item.due_at);
}

function AnalysisItem({ item, draftId, members, canApprove, onSaved }) {
  const [values, setValues] = useState({
    title: item.title || '',
    details: item.details || '',
    requirements: item.requirements || '',
    notes: item.notes || '',
    nextStep: item.next_step || '',
    dueAt: hasDateOnly(item) ? '' : asLocalInput(item.due_at),
    assigneeId: item.assignee_id || '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const terminal = item.status !== 'proposed';
  const metadata = item.analysis_metadata;
  const update = (key) => (event) => setValues((prev) => ({ ...prev, [key]: event.target.value }));
  const endpoint = `/api/work/analysis-drafts/${draftId}/items/${item.id}`;

  async function submit(path, options, approved = false) {
    setBusy(true);
    setError('');
    try {
      const result = await api(path, options);
      await onSaved(result.draft, approved);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }
  function save(event) {
    event.preventDefault();
    submit(
      endpoint,
      json('PATCH', {
        ...values,
        dueAt: values.dueAt ? new Date(values.dueAt).toISOString() : hasDateOnly(item) ? undefined : null,
        assigneeId: values.assigneeId || null,
      }),
    );
  }
  function review(decision) {
    submit(`${endpoint}/review`, json('POST', { decision }), decision === 'approve');
  }
  return (
    <article className="review-item">
      <header className="flex flex-wrap items-center gap-2">
        <strong>{item.title}</strong>
        <span className="tag">
          {{
            discussion: '논의',
            issue: '쟁점',
            decision: '결정',
            unresolved: '미결정',
            task: '업무 후보',
            next_step: '다음 단계',
            schedule: '일정',
            verification: '확인 필요',
          }[item.category] || item.category}
        </span>
        <span className={`tag ${terminal ? (item.status === 'approved' ? 'green' : 'amber') : ''}`}>
          {item.status === 'proposed' ? '검토 대기' : item.status === 'approved' ? '승인됨' : '거절됨'}
        </span>
        {item.confidence === 'low' && <span className="tag amber">불확실</span>}
      </header>
      {item.category === 'task' && (
        <p className="mt-2 text-sm">
          담당 후보 {metadata?.assigneeNames?.join(', ') || item.assignee_name || '확인 필요'}
          {metadata?.headcount && ` · ${metadata.headcount}명`}
          {' · '}{metadata?.agreement === 'confirmed' ? '담당 합의 확인' : '담당 검토 필요'}
          {' · '}{analysisDate(item)}
        </p>
      )}
      {metadata?.matches?.length > 0 && (
        <p className="mt-1 text-xs text-stone-600">
          {metadata.matches.map(({ name, status }) => `${name} · ${{ exact: '같은 이름의 구성원 1명', ambiguous: '동명이인 확인 필요', unmatched: '구성원 확인 필요' }[status]}`).join(' / ')}
        </p>
      )}
      {metadata?.dateExpression && (
        <p className="mt-1 text-sm">원문 날짜 표현 · {metadata.dateExpression}
          {item.category === 'schedule' && item.due_at && ` · ${analysisDate(item)}`}
        </p>
      )}
      {item.category !== 'task' && item.details && <p className="mt-2 text-sm">{item.details}</p>}
      {item.uncertainty && <p className="mt-2 text-sm text-stone-600">{item.uncertainty}</p>}
      <div className="mt-2 grid gap-2">
        <Evidence evidence={item.evidence} />
        <Evidence evidence={metadata?.dateBasis && [metadata.dateBasis]} title="날짜 해석 기준" />
      </div>
      {item.resulting_task_id && (
        <div className="mt-2 flex flex-wrap gap-2">
          <Link className="button secondary small" to={`/app/tasks?task=${item.resulting_task_id}`}>반영한 업무 열기</Link>
          <Link className="button secondary small" to="/app/roadmap">로드맵에서 업무 연결</Link>
        </div>
      )}
      <details className="mt-2">
        <summary className="cursor-pointer text-sm">상세 내용 및 검토</summary>
        <form className="mt-4 grid gap-3" onSubmit={save}>
          <div className="form-grid">
            <label className="field">
              항목 제목
              <input
                className="input"
                value={values.title}
                onChange={update('title')}
                disabled={terminal}
              />
            </label>
            <label className="field">
              담당자
              <select
                className="select"
                value={values.assigneeId}
                onChange={update('assigneeId')}
                disabled={terminal}
              >
                <option value="">확인 필요 / 미지정</option>
                {members.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.displayName}
                  </option>
                ))}
              </select>
            </label>
            <label className="field full">
              내용
              <textarea
                className="textarea"
                value={values.details}
                onChange={update('details')}
                disabled={terminal}
              />
            </label>
            <label className="field full">
              수행 조건
              <textarea
                className="textarea min-h-20"
                value={values.requirements}
                onChange={update('requirements')}
                disabled={terminal}
              />
            </label>
            <label className="field full">
              참고사항
              <textarea
                className="textarea"
                value={values.notes}
                onChange={update('notes')}
                maxLength={3000}
                disabled={terminal}
              />
            </label>
            <label className="field full">
              다음 단계
              <textarea
                className="textarea"
                value={values.nextStep}
                onChange={update('nextStep')}
                maxLength={1000}
                disabled={terminal}
              />
            </label>
            <label className="field">
              마감일
              <input
                className="input"
                type="datetime-local"
                value={values.dueAt}
                onChange={update('dueAt')}
                disabled={terminal}
              />
            </label>
          </div>
          <ErrorNotice>{error}</ErrorNotice>
          {!terminal && (
            <div className="flex flex-wrap gap-2">
              <button className="button secondary small" disabled={busy}>
                수정 저장
              </button>
              {canApprove && item.category !== 'task' && (
                <>
                  <button
                    type="button"
                    className="button small"
                    disabled={busy}
                    onClick={() => review('approve')}
                  >
                    승인
                  </button>
                  <button
                    type="button"
                    className="button secondary small"
                    disabled={busy}
                    onClick={() => review('reject')}
                  >
                    거절
                  </button>
                </>
              )}
            </div>
          )}
        </form>
      </details>
    </article>
  );
}
function ComparisonCard({ reviewItem, draftId, members, onApplied, canApprove }) {
  const item = reviewItem.item || {};
  const candidates = reviewItem.comparison?.candidates || reviewItem.candidate_matches || [];
  const [action, setAction] = useState('');
  const [targetTaskId, setTargetTaskId] = useState('');
  const [fields, setFields] = useState([]);
  const [approval, setApproval] = useState({
    title: item.title === '새 업무 후보' ? '' : item.title,
    description: item.details || '',
    requirements: item.requirements || '',
    assigneeId: item.assignee_id || '',
    dueAt: hasDateOnly(item) ? '' : asLocalInput(item.due_at),
  });
  const change = (key) => (event) =>
    setApproval((previous) => ({ ...previous, [key]: event.target.value }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const current = candidates.find((candidate) => candidate.taskId === targetTaskId);
  async function apply(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api(
        `/api/work/analysis-drafts/${draftId}/task-comparisons/${item.id}/apply`,
        json('POST', {
          action,
          targetTaskId: action === 'update' ? targetTaskId : undefined,
          ...approval,
          dueAt: approval.dueAt ? new Date(approval.dueAt).toISOString() : '',
          fields: action === 'update' ? fields : undefined,
        }),
      );
      await onApplied(action);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }
  if (reviewItem.status && reviewItem.status !== 'pending')
    return (
      <article className="rounded-xl border border-stone-200 p-4">
        <div className="row">
          <strong>{item.title}</strong>
          <span className="tag green">{reviewItem.status === 'ignored' ? '무시됨' : '반영됨'}</span>
        </div>
        {reviewItem.before_snapshot && reviewItem.after_snapshot && (
          <details className="mt-2 text-sm">
            <summary className="cursor-pointer">변경 이력</summary>
            <div className="grid-2 mt-3">
              {[
                ['변경 전', reviewItem.before_snapshot],
                ['변경 후', reviewItem.after_snapshot],
              ].map(([label, task]) => (
                <section key={label} className="rounded-lg bg-stone-50 p-3">
                  <h4 className="font-semibold">{label}</h4>
                  <p>
                    {task.title} · {dateTime(task.dueAt)}
                  </p>
                  <p>
                    담당 ·{' '}
                    {members.find((member) => member.id === task.assigneeId)?.displayName || '미지정'}
                  </p>
                  <p>{task.description}</p>
                  <p>{task.requirements}</p>
                </section>
              ))}
            </div>
          </details>
        )}
      </article>
    );
  return (
    <details className="rounded-xl border border-stone-200 p-4">
      <summary className="cursor-pointer text-sm font-semibold">{item.title} · 반영 선택</summary>
      <div className="row items-start mt-3">
        <div>
          <span className="tag amber">
            {reviewItem.comparison_type === 'new_candidate' ? '신규 업무 후보' : '중복 가능성 검토'}
          </span>
          <h3 className="mt-2 mb-1 text-sm font-semibold">{item.title}</h3>
          <p className="m-0 text-xs text-stone-500">
            {item.details || '설명 없음'} · 담당 {item.assignee_name || '미확정'} ·{' '}
            {analysisDate(item)}
          </p>
        </div>
        {reviewItem.comparison?.uncertain && <span className="tag amber">판단 불확실</span>}
      </div>
      <div className="grid gap-2">
        {candidates.map((candidate) => (
          <div key={candidate.taskId} className="rounded-lg bg-stone-50 p-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <strong>{candidate.title}</strong>
              <span>{Math.round((candidate.score || 0) * 100)}% 유사</span>
            </div>
            <p className="mt-1 mb-0 text-stone-500">
              기존 담당 {candidate.assigneeName || '미지정'} · {dateTime(candidate.dueAt)}
            </p>
            {candidate.description && <p className="mt-1">{candidate.description}</p>}
            {candidate.requirements && <p className="mt-1">수행 조건 · {candidate.requirements}</p>}
            {candidate.reasons?.map((reason) => (
              <p className="mt-1 mb-0 text-stone-500" key={reason}>
                · {reason}
              </p>
            ))}
          </div>
        ))}
      </div>
      {canApprove && (
        <form className="mt-3 grid gap-3" onSubmit={apply}>
          <div className="flex flex-wrap gap-2">
            {[
              ['create', '신규 업무 생성'],
              ['update', '기존 업무 수정'],
              ['ignore', '무시'],
            ].map(([value, label]) => (
              <button
                type="button"
                key={value}
                disabled={
                  busy ||
                  (value === 'update' && !candidates.some((candidate) => candidate.possibleDuplicate))
                }
                onClick={() => setAction(value)}
                className={`button small ${action === value ? '' : 'secondary'}`}
              >
                {label}
              </button>
            ))}
          </div>
          {(action === 'create' || action === 'update') && (
            <div className="form-grid">
              <label className="field">
                반영할 업무명
                <input
                  className="input"
                  value={approval.title}
                  onChange={change('title')}
                  maxLength={160}
                  required={action === 'create' || fields.includes('title')}
                />
              </label>
              <label className="field">
                반영할 마감일
                <input
                  className="input"
                  type="datetime-local"
                  value={approval.dueAt}
                  onChange={change('dueAt')}
                  required={action === 'create' || fields.includes('dueAt')}
                />
              </label>
              <label className="field">
                반영할 담당자
                <select className="select" value={approval.assigneeId} onChange={change('assigneeId')}>
                  <option value="">미지정</option>
                  {members.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.displayName}{members.filter((candidate) => candidate.displayName === member.displayName).length > 1 ? ` (${member.email})` : ''}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field full">
                반영할 설명
                <textarea
                  className="textarea"
                  maxLength={5000}
                  value={approval.description}
                  onChange={change('description')}
                />
              </label>
              <label className="field full">
                반영할 수행 조건
                <textarea
                  className="textarea"
                  maxLength={5000}
                  value={approval.requirements}
                  onChange={change('requirements')}
                />
              </label>
            </div>
          )}
          {action === 'update' && (
            <div className="mt-3 grid gap-2">
              <label className="field">
                수정 대상
                <select
                  className="select"
                  value={targetTaskId}
                  onChange={(event) => setTargetTaskId(event.target.value)}
                >
                  <option value="">업무 선택</option>
                  {candidates.map((candidate) => (
                    <option
                      key={candidate.taskId}
                      value={candidate.taskId}
                      disabled={!candidate.possibleDuplicate}
                    >
                      {candidate.title}
                      {candidate.possibleDuplicate ? '' : ' · 불확실'}
                    </option>
                  ))}
                </select>
              </label>
              <div className="grid grid-cols-2 gap-2 text-xs">
                {[
                  ['title', '업무명'],
                  ['description', '설명'],
                  ['requirements', '수행 조건'],
                  ['assigneeId', '담당자'],
                  ['dueAt', '마감일'],
                ].map(([field, label]) => (
                  <label className="flex items-center gap-2" key={field}>
                    <input
                      type="checkbox"
                      checked={fields.includes(field)}
                      onChange={(event) =>
                        setFields((prev) =>
                          event.target.checked ? [...prev, field] : prev.filter((x) => x !== field),
                        )
                      }
                    />
                    {label}
                  </label>
                ))}
              </div>
              {current && (
                <p className="notice">
                  기존 업무: {current.title}
                  <br />
                  변경 후 후보 · {approval.title || item.title} ·{' '}
                  {members.find((member) => member.id === approval.assigneeId)?.displayName || '미지정'}{' '}
                  · {dateTime(approval.dueAt)}
                </p>
              )}
            </div>
          )}
          {error && <ErrorNotice>{error}</ErrorNotice>}
          <button
            className="button w-fit"
            disabled={busy || !action || (action === 'update' && (!targetTaskId || !fields.length))}
          >
            {busy ? '반영 중…' : '선택한 변경 승인'}
          </button>
        </form>
      )}
    </details>
  );
}
