import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, json, messageOf } from '../api.js';
import { useProjects } from '../session.js';
import { EmptyState, Mascot, PageHeading, PanelHeader, ErrorNotice } from '../ui.jsx';

export default function AssistantPage() {
  const { currentProject } = useProjects();
  const [messages, setMessages] = useState([]);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const history = useRef(null);
  const [replyCount, setReplyCount] = useState(0);
  useEffect(() => {
    if (history.current) history.current.scrollTop = history.current.scrollHeight;
  }, [messages]);
  async function load() {
    if (!currentProject) return;
    setLoading(true);
    setError('');
    try {
      const data = await api(`/api/assistant/projects/${currentProject.id}/conversation`);
      setMessages(data.messages || []);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    setMessages([]);
    load();
  }, [currentProject?.id]);
  async function ask(value = question) {
    if (!value.trim() || busy) return;
    const text = value.trim();
    setQuestion('');
    setBusy(true);
    setError('');
    setMessages((prev) => [...prev, { id: `local-${Date.now()}`, role: 'user', content: text }]);
    try {
      const result = await api(
        `/api/assistant/projects/${currentProject.id}/chat`,
        json('POST', { question: text }),
      );
      const conversation = await api(`/api/assistant/projects/${currentProject.id}/conversation`);
      setMessages(conversation.messages || []);
      if (!result.saved)
        setMessages((prev) => [
          ...prev,
          {
            id: `answer-${Date.now()}`,
            role: 'assistant',
            content: result.answer,
            sources: result.sources,
            ephemeral: true,
          },
        ]);
      setReplyCount((count) => count + 1);
    } catch (cause) {
      setMessages((list) => list.filter(({ id }) => !String(id).startsWith('local-')));
      setQuestion(text);
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }
  const examples = [
    '우리 팀 업무 목록을 보여줘',
    '내가 담당한 업무는?',
    '미제출 업무가 있어?',
    '마감이 임박하거나 지난 업무는?',
    '최근 확정된 결정 사항은?',
    '아직 해결되지 않은 쟁점은?',
    '최근 분석된 회의 기록은?',
  ];
  return (
    <main className="page">
      <PageHeading
        title="내 AI 도우미"
        subtitle={`${currentProject.name}의 Neon 데이터만 규칙으로 조회합니다.`}
        action={
          <Link className="button secondary" to="/app/letters">
            ♡ 마음의 편지
          </Link>
        }
      />
      <div className="chat-layout">
        <section className="card panel chat-panel">
          <PanelHeader
            title="사이:다 도우미"
            description={
              busy ? '프로젝트 자료를 확인하고 있어요…' : '규칙 기반 DB 조회 · OpenAI API 미호출'
            }
            icon={
              <Mascot
                key={busy ? 'thinking' : replyCount}
                className="chat-avatar"
                mood={busy ? 'thinking-confused' : 'saying'}
                motion={busy || replyCount > 0}
                idle={!busy && replyCount === 0}
              />
            }
          />
          <div ref={history} className="chat-history flex-1 space-y-3" aria-live="polite">
            {loading && <p className="text-sm text-stone-500">대화를 불러오는 중…</p>}
            {!loading && messages.length === 0 && (
              <EmptyState mood="thinking-confused" title="무엇을 확인할까요?">
                프로젝트 업무와 승인된 기록을 질문할 수 있어요.
              </EmptyState>
            )}
            {messages.map((message) => (
              <div
                key={message.id}
                className={`chat-bubble ${message.role === 'user' ? 'chat-bubble-user' : 'chat-bubble-assistant'}`}
              >
                <p className="m-0 whitespace-pre-wrap">{message.content}</p>
                {message.role === 'assistant' && (
                  <small className="mt-2 block text-xs text-stone-600">
                    규칙 기반{message.ephemeral && ' · 저장 안 함'}
                    {!!message.sources?.length && (
                      <span className="block">
                        자료 · {message.sources.map((source) => source.label || source.type).join(' · ')}
                      </span>
                    )}
                  </small>
                )}
              </div>
            ))}
          </div>
          {error && <ErrorNotice withMascot>{error}</ErrorNotice>}
          <form
            className="chat-composer"
            onSubmit={(event) => {
              event.preventDefault();
              ask();
            }}
          >
            <textarea
              className="textarea min-h-12 flex-1"
              rows="2"
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              maxLength="2000"
              aria-label="프로젝트에 질문하기"
              placeholder="프로젝트에 질문하기"
              disabled={busy || loading}
            />
            <button className="button h-12" disabled={busy || loading || !question.trim()}>
              {busy ? '…' : '질문'}
            </button>
          </form>
        </section>
        <aside className="card panel">
          <PanelHeader title="질문 예시" />
          <div className="mt-4 grid gap-2">
            {examples.map((example) => (
              <button
                key={example}
                className="button secondary justify-start text-left"
                disabled={busy || loading}
                onClick={() => ask(example)}
              >
                {example}
              </button>
            ))}
          </div>
          <p className="notice mt-4">
            마음의 편지 상담 원문은 프로젝트 조회와 분리되어 있습니다. 자료가 없거나 질문 유형을 지원하지
            않으면 추측하지 않습니다.
          </p>
        </aside>
      </div>
    </main>
  );
}
