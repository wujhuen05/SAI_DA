import React, { useEffect, useRef, useState } from 'react';

const brandMarks = {
  light: { src: '/assets/brand/dark.png', width: 1405, height: 609 },
  dark: { src: '/assets/brand/light.png', width: 1260, height: 485 },
};

export function BrandLogo({ background = 'light', className = '', alt = '사이:다', ...props }) {
  const mark = brandMarks[background === 'dark' ? 'dark' : 'light'];
  return (
    <img
      className={`brand-logo ${className}`.trim()}
      src={mark.src}
      width={mark.width}
      height={mark.height}
      alt={alt}
      decoding="async"
      {...props}
    />
  );
}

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

export function Mascot({
  mood = 'default',
  alt = '',
  className = '',
  motion = false,
  idle = false,
  interactive = false,
  wrapperClassName = '',
}) {
  const [reaction, setReaction] = useState(0);
  const reactionTimer = useRef(0);
  useEffect(
    () => () => window.clearTimeout(reactionTimer.current),
    [],
  );
  function reactToClick() {
    setReaction((previous) => previous + 1);
    window.clearTimeout(reactionTimer.current);
    reactionTimer.current = window.setTimeout(() => setReaction(0), 430);
  }
  const image = (
    <img
      key={reaction}
      className={`mascot ${className}`}
      src={`/assets/mascot/${encodeURIComponent(mascotAssets[mood])}`}
      alt={alt}
      data-mascot-motion={motion ? mood : undefined}
      data-mascot-idle={idle && !motion && reaction === 0 ? '' : undefined}
      data-mascot-play={reaction > 0 ? '' : undefined}
    />
  );
  if (!interactive) return image;
  return (
    <button
      className={`mascot-interactive ${wrapperClassName}`.trim()}
      type="button"
      aria-label="마스코트에 인사하기"
      onClick={reactToClick}
    >
      {image}
    </button>
  );
}

export function MotionEnvironment() {
  useEffect(() => {
    const syncVisibility = () => {
      document.documentElement.dataset.motionVisible = String(!document.hidden);
    };
    syncVisibility();
    document.addEventListener('visibilitychange', syncVisibility);
    return () => {
      document.removeEventListener('visibilitychange', syncVisibility);
      delete document.documentElement.dataset.motionVisible;
    };
  }, []);
  return null;
}

export function MotionBackground({ variant = 'workspace', clouds = false }) {
  return (
    <div className={`motion-background motion-background--${variant}`} aria-hidden="true">
      <span className="motion-pixel motion-pixel--one" />
      <span className="motion-pixel motion-pixel--two" />
      {clouds && <span className="motion-cloud motion-cloud--one" />}
      {clouds && <span className="motion-cloud motion-cloud--two" />}
    </div>
  );
}

export function PageTransition({ children, className = '' }) {
  return <div className={`page-transition ${className}`.trim()}>{children}</div>;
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
      <Mascot mood={mood} motion />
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

export function RPGDialogue({
  mood = 'default',
  children,
  action,
  dismiss,
  className = '',
  role,
  interactive = false,
  idle = false,
}) {
  return (
    <div className={`rpg-dialogue ${className}`} role={role} data-mood={mood}>
      <div className="rpg-portrait">
        <Mascot mood={mood} motion={!idle} idle={idle} interactive={interactive} />
      </div>
      <div className="rpg-bubble">
        <div className="rpg-heading">
          <span className="rpg-speaker">사이:다 도우미</span>
          {dismiss && (
            <button type="button" className="toast-close" onClick={dismiss} aria-label="알림 닫기">
              ×
            </button>
          )}
        </div>
        <div className="rpg-copy">{children}</div>
        {action && <div className="rpg-action">{action}</div>}
      </div>
    </div>
  );
}

export function MascotNotice({ mood, children }) {
  return (
    <RPGDialogue mood={mood} className="mascot-notice" role="status">
      {children}
    </RPGDialogue>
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
  if (!children) return null;
  return withMascot ? (
    <RPGDialogue mood="difficulty" role="alert">
      {children}
    </RPGDialogue>
  ) : (
    <p className="notice error" role="alert">
      {children}
    </p>
  );
}

export function TaskSubmissionTag({ task }) {
  const state = task.submission_state || task.submissionState;
  if (state === 'submitted') return <span className="tag task-status green">제출 완료</span>;
  if (state === 'late_submitted') return <span className="tag task-status amber">지각 제출</span>;
  if (state === 'overdue') return <span className="tag task-status red">미제출 · 마감 초과</span>;
  if (state === 'deadline_today') return <span className="tag task-status amber">오늘 마감</span>;
  if (state === 'deadline_soon') return <span className="tag task-status amber">마감 임박</span>;
  return <span className="tag task-status">미제출</span>;
}
