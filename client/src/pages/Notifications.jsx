import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, dateTime, json, messageOf } from '../api.js';
import { useProjects } from '../session.js';
import { ErrorNotice, PageHeading, PanelHeader } from '../ui.jsx';

function notificationPath(item) {
  if (item.related_task_id) return `/app/tasks?task=${encodeURIComponent(item.related_task_id)}`;
  if (item.related_milestone_id) return `/app/roadmap?milestone=${encodeURIComponent(item.related_milestone_id)}`;
  if (item.event_type === 'new_letter') return '/app/letters';
  return '/app/notifications';
}

export function NotificationList({ projectId, items, onRead, preview = false }) {
  const navigate = useNavigate();
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  async function read(item, destination) {
    setPending(item.id);
    setError('');
    try {
      await api(`/api/projects/${projectId}/notifications/${item.id}/read`, json('PATCH', {}));
      onRead(item.id);
      if (destination) navigate(destination);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setPending('');
    }
  }

  return <>
    <ErrorNotice>{error}</ErrorNotice>
    <ul className="list focus-list">
      {items.map((item) => {
        const destination = notificationPath(item);
        return <li className="list-row" key={item.id}>
          <Link className="list-copy notification-link" to={destination} onClick={(event) => {
            if (item.read_at || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            if (!pending) read(item, destination);
          }}>
            <strong>{item.title}{!item.read_at && <span className="unread-dot" aria-label="읽지 않음" />}</strong>
            <small>{[item.body, dateTime(item.created_at)].filter(Boolean).join(' · ')}</small>
          </Link>
          {!preview && !item.read_at && <button className="button secondary small" disabled={Boolean(pending)}
            onClick={() => read(item)}>{pending === item.id ? '처리 중…' : '읽음'}</button>}
        </li>;
      })}
    </ul>
  </>;
}

export default function Notifications() {
  const { currentProject: project } = useProjects();
  const [items, setItems] = useState([]);
  const [page, setPage] = useState(0);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    api(`/api/projects/${project.id}/notifications?page=${page}`, { signal: controller.signal })
      .then((result) => {
        setItems(result.notifications);
        setData(result);
      })
      .catch((cause) => { if (!controller.signal.aborted) setError(messageOf(cause)); });
    return () => controller.abort();
  }, [project.id, page]);

  function markRead(id) {
    setItems((previous) => previous.map((item) => item.id === id ? { ...item, read_at: new Date().toISOString() } : item));
    setData((previous) => ({ ...previous, unreadCount: Math.max(0, previous.unreadCount - 1) }));
  }

  function move(next) {
    setError('');
    setData(null);
    setPage(next);
  }

  return <main className="page">
    <PageHeading title="알림함" subtitle={project.name}
      action={<Link className="button secondary small" to="/app/settings">카카오 알림 관리</Link>} />
    <section className="card panel">
      <PanelHeader title="전체 알림" action={data?.unreadCount > 0 ? <span className="tag">읽지 않음 {data.unreadCount}</span> : null} />
      <ErrorNotice>{error}</ErrorNotice>
      {!data && !error && <p role="status" className="mt-3">알림을 불러오는 중…</p>}
      {data && (items.length ? <NotificationList projectId={project.id} items={items} onRead={markRead} /> : <p className="mt-3">알림이 없습니다.</p>)}
      {(page > 0 || data?.hasMore) && <nav className="guide-controls mt-3" aria-label="알림 페이지">
        <button className="button secondary small" disabled={!data || page === 0} onClick={() => move(page - 1)}>이전</button>
        <span aria-live="polite">{page + 1} 페이지</span>
        <button className="button secondary small" disabled={!data?.hasMore} onClick={() => move(page + 1)}>다음</button>
      </nav>}
    </section>
  </main>;
}
