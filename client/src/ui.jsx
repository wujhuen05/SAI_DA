import React from 'react';

export const BRAND = '/assets/brand/KakaoTalk_Photo_2026-11-28-16-39-19%20002.png';
const mascotAssets = {
  default: 'mascot-default.png',
  // The shipped filename starts with a space. Encode it in the URL without renaming the original.
  'reminder-speak': ' mascot-reminder-speak.png',
  'thinking-confused': 'mascot-thinking-confused.png',
  'reminder-warning': 'mascot-reminder-warning.png',
  tired: 'mascot-tired.png',
  saying: 'mascot-saying.png',
  good: 'mascot-good.png',
  difficulty: 'mascot-difficulty.png',
};

export function Mascot({ mood = 'default', alt = '', className = '' }) {
  return (
    <img
      className={`mascot ${className}`}
      src={`/assets/mascot/${encodeURIComponent(mascotAssets[mood])}`}
      alt={alt}
    />
  );
}

export function PanelHeader({ title, description, action, icon, className = '' }) {
  return (
    <header className={`panel-header ${className}`}>
      {icon}
      <div className="panel-heading">
        <h2 className="card-title">{title}</h2>
        {description && <p className="card-description">{description}</p>}
      </div>
      {action}
    </header>
  );
}

export function EmptyState({ mood = 'default', title, children, action }) {
  return (
    <section className="empty-state">
      <Mascot mood={mood} />
      <strong>{title}</strong>
      {children && <p>{children}</p>}
      {action}
    </section>
  );
}

export function StepTrail({ steps, current, label }) {
  return (
    <ol className="step-trail" aria-label={label}>
      {steps.map((step, index) => (
        <li
          key={step}
          aria-current={index === current ? 'step' : undefined}
          className={index < current ? 'step-done' : undefined}
        >
          {step}
        </li>
      ))}
    </ol>
  );
}

export function MascotNotice({ mood, children }) {
  return (
    <div className="notice mascot-notice" role="status">
      <Mascot mood={mood} />
      {children}
    </div>
  );
}

export function PageHeading({ title, subtitle, action }) {
  return (
    <header className="page-heading">
      <div>
        <h1 className="page-title">{title}</h1>
        {subtitle && <p className="page-subtitle">{subtitle}</p>}
      </div>
      {action}
    </header>
  );
}
export function NoProject({ title, onPick }) {
  return (
    <div className="page">
      <PageHeading title={title} subtitle="프로젝트를 선택하면 관련 업무와 기록을 확인할 수 있어요." />
      <EmptyState
        title="선택한 프로젝트가 없어요."
        action={
          <button className="button" onClick={onPick}>
            프로젝트 목록 열기
          </button>
        }
      >
        프로젝트를 만들거나 초대 코드로 참여해 주세요.
      </EmptyState>
    </div>
  );
}
export function PageLoading() {
  return (
    <div className="page">
      <div className="card text-sm text-stone-500">프로젝트 자료를 불러오고 있어요…</div>
    </div>
  );
}
export function ErrorNotice({ children, withMascot = false }) {
  return children ? (
    <p className={`notice error ${withMascot ? 'mascot-notice' : ''}`} role="alert">
      {withMascot && <Mascot mood="difficulty" />}
      <span>{children}</span>
    </p>
  ) : null;
}

export function TaskSubmissionTag({ task }) {
  const state = task.submission_state || task.submissionState;
  if (state === 'submitted') return <span className="tag task-status green">제출 완료</span>;
  if (state === 'late_submitted') return <span className="tag task-status amber">지각 제출</span>;
  if (state === 'overdue') return <span className="tag task-status red">미제출 · 마감 초과</span>;
  if (state === 'deadline_soon') return <span className="tag task-status amber">마감 임박</span>;
  return <span className="tag task-status">미제출</span>;
}
