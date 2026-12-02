import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, dateTime, json, messageOf } from '../api.js';
import { projectRoles, useProjects } from '../session.js';
import {
  Mascot,
  MascotNotice,
  RPGDialogue,
  PanelHeader,
  StepTrail,
  PageHeading,
  ErrorNotice,
} from '../ui.jsx';

export default function Letters() {
  const { currentProject: project } = useProjects();
  const endpoint = `/api/letters/projects/${project.id}`;
  const [tab, setTab] = useState('write');
  const [recipients, setRecipients] = useState([]);
  const [inbox, setInbox] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [original, setOriginal] = useState('');
  const [draft, setDraft] = useState('');
  const [source, setSource] = useState('');
  const [tone, setTone] = useState('soft');
  const [audience, setAudience] = useState('teammate');
  const [consent, setConsent] = useState(false);
  const [availability, setAvailability] = useState(null);
  const [rewriting, setRewriting] = useState(false);
  const [rewriteError, setRewriteError] = useState('');
  const rewriteRequest = useRef(null);
  const [recipient, setRecipient] = useState('');
  const [approved, setApproved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const pendingSend = useRef(null);
  const selected = inbox.find((letter) => letter.id === selectedId);

  async function load(signal) {
    setLoading(true);
    setError('');
    try {
      const [people, letters] = await Promise.all(
        ['recipients', 'inbox'].map((path) => api(`${endpoint}/${path}`, { signal })),
      );
      setRecipients(people.recipients);
      setInbox(letters.messages);
    } catch (cause) {
      if (!signal?.aborted) setError(messageOf(cause));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    api(`${endpoint}/rewrite`, { signal: controller.signal })
      .then(setAvailability)
      .catch((cause) => {
        if (!controller.signal.aborted) setAvailability({ available: false, message: messageOf(cause) });
      });
    return () => {
      controller.abort();
      rewriteRequest.current?.abort();
    };
  }, [endpoint]);

  function clearDraft() {
    setOriginal('');
    setDraft('');
    setRecipient('');
    setSource('');
    setConsent(false);
    setRewriteError('');
    setApproved(false);
  }

  async function polish() {
    if (!availability?.available || !original.trim() || !consent || rewriting || busy) return;
    const controller = new AbortController();
    rewriteRequest.current = controller;
    setRewriting(true);
    setRewriteError('');
    setApproved(false);
    setConsent(false);
    try {
      const { draft: result, source: provider } = await api(`${endpoint}/rewrite`, {
        ...json('POST', { original, tone, audience, externalConsent: true }),
        signal: controller.signal,
      });
      if (!['openai', 'mock'].includes(provider) || typeof result !== 'string' || !result.trim()) {
        throw new Error('검토할 수 있는 전달문을 받지 못했습니다.');
      }
      setDraft(result);
      setSource(provider);
      setNotice('');
    } catch (cause) {
      if (!controller.signal.aborted) setRewriteError(messageOf(cause));
    } finally {
      if (!controller.signal.aborted) setRewriting(false);
    }
  }

  async function send(event) {
    event.preventDefault();
    if (!draft?.trim() || !recipient || !approved || busy || rewriting) return;
    const recipientIds = recipient === '__team__' ? recipients.map(({ id }) => id) : [recipient];
    const signature = JSON.stringify([draft, recipientIds]);
    if (pendingSend.current?.signature !== signature) {
      pendingSend.current = { signature, requestKey: crypto.randomUUID() };
    }
    setBusy(true);
    setError('');
    try {
      const result = await api(
        `${endpoint}/send`,
        json('POST', {
          body: draft,
          recipientIds,
          approvalConfirmed: true,
          requestKey: pendingSend.current.requestKey,
        }),
      );
      setNotice(
        result.duplicate ? '이미 전달된 편지입니다.' : `${result.deliveredCount}명에게 전달했습니다.`,
      );
      clearDraft();
      pendingSend.current = null;
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }

  async function openLetter(letter) {
    setSelectedId(letter.id);
    if (letter.read_at) return;
    setError('');
    try {
      const result = await api(`${endpoint}/inbox/${letter.id}/read`, json('PATCH', {}));
      setInbox((list) => list.map((entry) => (entry.id === letter.id ? result.message : entry)));
    } catch (cause) {
      setError(messageOf(cause));
    }
  }

  const unread = inbox.filter((letter) => !letter.read_at).length;
  return (
    <main className="page letter-page">
      <PageHeading
        title="마음의 편지"
        subtitle="개인 도우미의 비공개 모드입니다. 전달을 승인한 문안만 편지함으로 보냅니다."
        action={
          <Link className="button secondary" to="/app/assistant">
            프로젝트 질문
          </Link>
        }
      />
      <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="편지함 보기">
        <button
          className={`button ${tab === 'write' ? '' : 'secondary'}`}
          aria-pressed={tab === 'write'}
          onClick={() => setTab('write')}
        >
          편지 쓰기
        </button>
        <button
          className={`button ${tab === 'inbox' ? '' : 'secondary'}`}
          aria-pressed={tab === 'inbox'}
          onClick={() => setTab('inbox')}
        >
          받은 편지함{unread ? ` (${unread})` : ''}
        </button>
      </div>
      <ErrorNotice withMascot>{error}</ErrorNotice>
      {tab === 'write' ? (
        <form className="card panel letter-panel grid max-w-3xl gap-4" onSubmit={send}>
          <PanelHeader
            title="비공개 상담"
            description="프로젝트에 원문을 공유하지 않습니다. 수신자는 승인된 전달문만 받습니다."
          />
          {!source && !notice && !rewriting && (
            <RPGDialogue mood="saying">
              전하고 싶은 말을 편하게 적어 보세요. 보낼 문안은 직접 확인할 수 있어요.
            </RPGDialogue>
          )}
          {rewriting && (
            <MascotNotice mood="thinking-confused">전달하기 좋은 문장을 정리하고 있어요.</MascotNotice>
          )}
          <StepTrail
            label="편지 작성 단계"
            steps={['작성', '정리', '확인', '전달']}
            current={notice && !draft ? 3 : draft.trim() ? 2 : rewriting || original.trim() ? 1 : 0}
          />
          {availability?.available ? (
            <fieldset className="grid gap-3" disabled={busy || rewriting}>
              <legend className="font-semibold">OpenAI로 문장 정리</legend>
              <label className="field">
                상담 원문
                <textarea
                  className="textarea min-h-36"
                  maxLength={2000}
                  value={original}
                  onChange={(event) => {
                    setOriginal(event.target.value);
                    setConsent(false);
                  }}
                />
              </label>
              <div className="form-grid">
                <label className="field">
                  말투
                  <select
                    className="select"
                    value={tone}
                    onChange={(event) => {
                      setTone(event.target.value);
                      setConsent(false);
                    }}
                  >
                    <option value="soft">부드럽게</option>
                    <option value="polite">정중하게</option>
                    <option value="concise">간결하게</option>
                  </select>
                </label>
                <label className="field">
                  수신 대상 유형
                  <select
                    className="select"
                    value={audience}
                    onChange={(event) => {
                      setAudience(event.target.value);
                      setConsent(false);
                    }}
                  >
                    <option value="teammate">팀원</option>
                    <option value="team">팀 전체</option>
                    <option value="instructor">교수·지도자</option>
                    <option value="other">기타 상대</option>
                  </select>
                </label>
              </div>
              <p className="notice">
                문장 정리를 요청하면 상담 원문, 말투, 수신 대상 유형을 OpenAI에 전송합니다. 실제 수신자
                정보는 전송하지 않습니다. 원문에서 이름·연락처 등 민감한 정보를 지워 주세요. OpenAI의
                기본 오남용 모니터링 로그에는 내용이 최대 30일 보관될 수 있습니다.{' '}
                <a
                  className="underline"
                  href="https://developers.openai.com/api/docs/guides/your-data"
                  target="_blank"
                  rel="noreferrer"
                >
                  데이터 처리 정책
                </a>
              </p>
              <label className="letter-approval">
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(event) => setConsent(event.target.checked)}
                />
                이번 문장 정리를 위해 위 내용을 OpenAI에 전송하는 데 동의합니다.
              </label>
              <button
                className="button secondary w-fit"
                type="button"
                disabled={!original.trim() || !consent}
                onClick={polish}
              >
                {rewriting ? '정리 중…' : 'OpenAI로 정리하기'}
              </button>
            </fieldset>
          ) : (
            <p className="notice" role="status">
              {availability?.message ??
                'AI 문장 정리 상태를 확인하고 있어요. 전달문은 직접 작성할 수 있어요.'}
            </p>
          )}
          <ErrorNotice withMascot>{rewriteError}</ErrorNotice>
          {source && (
            <MascotNotice mood="saying">
              {source === 'openai' ? 'OpenAI 생성 초안' : '테스트용 모의 응답'} · 확인하고 직접 수정할 수
              있어요.
            </MascotNotice>
          )}
          <label className="field">
            최종 전달문
            <textarea
              className="textarea min-h-36"
              maxLength={4000}
              value={draft}
              required
              disabled={busy || rewriting}
              onChange={(event) => {
                setDraft(event.target.value);
                setNotice('');
                setApproved(false);
              }}
            />
          </label>
          <label className="field">
            수신 대상
            <select
              className="select"
              required
              value={recipient}
              disabled={busy || rewriting || loading}
              onChange={(event) => {
                setRecipient(event.target.value);
                setApproved(false);
              }}
            >
              <option value="">{loading ? '수신자 불러오는 중…' : '프로젝트 멤버 선택'}</option>
              {recipients.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.displayName} · {projectRoles[person.role]}
                </option>
              ))}
              {recipients.length > 0 && <option value="__team__">프로젝트 팀원 전체</option>}
            </select>
          </label>
          {!loading && !recipients.length && (
            <p className="text-sm text-stone-600">
              프로젝트에 다른 팀원이 합류하면 편지를 보낼 수 있어요.
            </p>
          )}
          <label className="letter-approval">
            <input
              type="checkbox"
              checked={approved}
              disabled={busy || rewriting}
              onChange={(event) => setApproved(event.target.checked)}
            />
            문안과 수신 대상을 확인했으며 익명 전달을 승인합니다.
          </label>
          <p className="text-xs text-stone-600">
            받는 사람에게 이름이 표시되지 않습니다. 전달 확인을 위한 내부 기록은 서버에 남습니다.
          </p>
          <button
            className="button w-fit"
            disabled={busy || rewriting || !recipient || !approved || !draft.trim()}
          >
            {busy ? '전달 중…' : '편지 전달'}
          </button>
          {(original || draft) && (
            <button
              type="button"
              className="button ghost w-fit"
              disabled={busy || rewriting}
              onClick={clearDraft}
            >
              초안 지우기
            </button>
          )}
          {notice && <MascotNotice mood="good">{notice}</MascotNotice>}
        </form>
      ) : (
        <section className="card panel letter-panel max-w-3xl">
          <PanelHeader
            title="받은 편지함"
            icon={<Mascot className="panel-mascot" mood="saying" />}
            action={
              <button className="button secondary small" onClick={() => load()} disabled={loading}>
                새로고침
              </button>
            }
          />
          {loading && (
            <p className="mt-4" role="status">
              편지를 불러오는 중…
            </p>
          )}
          {!loading && !inbox.length && (
            <p className="mt-4 text-sm text-stone-600">받은 편지가 없습니다.</p>
          )}
          <div className="mt-4 grid gap-2">
            {inbox.map((letter) => (
              <button
                key={letter.id}
                onClick={() => openLetter(letter)}
                aria-pressed={selectedId === letter.id}
                className={`row rounded-lg border border-stone-200 p-3 text-left text-sm ${letter.read_at ? 'bg-white' : 'bg-lime-50'}`}
              >
                <strong>{letter.anonymous ? '익명 편지' : '마음의 편지'}</strong>
                <small>
                  {dateTime(letter.created_at)} · {letter.read_at ? '읽음' : '읽지 않음'}
                </small>
              </button>
            ))}
          </div>
          {selected && (
            <article className="mt-4 rounded-xl bg-stone-50 p-4">
              <div className="row">
                <h3 className="font-semibold">편지 내용</h3>
                <button className="button ghost small" onClick={() => setSelectedId('')}>
                  닫기
                </button>
              </div>
              <p className="whitespace-pre-wrap text-sm leading-7">{selected.body}</p>
            </article>
          )}
        </section>
      )}
    </main>
  );
}
