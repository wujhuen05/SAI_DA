import React, { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { RPGDialogue } from './ui.jsx';

const eventMoods = {
  task_assigned: 'reminder-speak',
  task_updated: 'reminder-speak',
  deadline_soon: 'reminder-warning',
  deadline_today: 'reminder-warning',
  overdue: 'reminder-warning',
  task_completed: 'good',
  submission: 'good',
  late_submission: 'good',
  new_letter: 'saying',
  milestone_deadline_soon: 'reminder-warning',
  milestone_deadline_today: 'reminder-warning',
  milestone_overdue: 'reminder-warning',
  milestone_completed: 'good',
  milestone_schedule_changed: 'reminder-speak',
};

export default function ProjectToast({ projectId, userId }) {
  const [toast, setToast] = useState(null);
  const seen = useRef(new Set());
  const key = `saida.toast.${userId}.${projectId}`;

  useEffect(() => {
    try {
      seen.current = new Set(JSON.parse(sessionStorage.getItem(key) || '[]'));
    } catch {
      seen.current = new Set();
    }
    const controller = new AbortController();
    let busy = false;
    let lastCheck = 0;
    async function refresh() {
      if (busy || document.visibilityState === 'hidden' || Date.now() - lastCheck < 5000) return;
      busy = true;
      lastCheck = Date.now();
      try {
        const { notifications } = await api(`/api/projects/${projectId}/notifications`, {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        const unread = notifications.filter((item) => !item.read_at && eventMoods[item.event_type]);
        const next = unread.find((item) => !seen.current.has(item.id));
        if (!next) return;
        for (const { id } of unread) seen.current.add(id);
        try {
          sessionStorage.setItem(key, JSON.stringify([...seen.current].slice(-200)));
        } catch {
          /* The in-memory set still suppresses repeats on this visit. */
        }
        setToast(next);
      } catch {
        /* The notifications list remains available on Home. */
      } finally {
        busy = false;
      }
    }
    refresh();
    const interval = window.setInterval(refresh, 45_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      controller.abort();
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [key, projectId]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 8000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  return (
    <div className="toast-region" aria-live="polite" aria-atomic="true">
      {toast && (
        <RPGDialogue
          key={toast.id}
          mood={eventMoods[toast.event_type]}
          className="project-toast"
          dismiss={() => setToast(null)}
        >
          <strong>
            {toast.event_type === 'new_letter' ? '새 마음의 편지가 도착했어요.' : toast.title}
          </strong>
          {toast.event_type === 'new_letter' ? (
            <p>받은 편지함에서 확인할 수 있어요.</p>
          ) : (
            <p>{toast.body}</p>
          )}
        </RPGDialogue>
      )}
    </div>
  );
}
