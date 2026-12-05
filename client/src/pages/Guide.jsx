import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Mascot, PanelHeader } from '../ui.jsx';

const pages = {
  tasks: ['업무와 제출', '업무를 열면 마감과 상태를 확인하고 링크나 파일을 제출할 수 있어요.'],
  roadmap: ['프로젝트 로드맵', '마일스톤에 업무를 연결하고 팀의 다음 목표를 확인하세요.'],
  records: ['기록 분석', '회의 기록과 이전 분석 결과를 확인할 수 있어요.'],
  letters: ['마음의 편지', '협업 중 전하고 싶은 마음을 편지로 정리해 보세요.'],
  assistant: ['내 AI 도우미', '현재 프로젝트의 내 업무와 제출 현황을 질문해 보세요.'],
  notifications: ['알림함', '알림을 열어 관련 업무나 마일스톤으로 이동하고 읽음 상태를 관리하세요.'],
  settings: ['카카오 알림', '계정 연결과 메시지 동의 상태, 알림 종류를 확인할 수 있어요.'],
  personal: ['개인 설정', '사이:다에 표시할 이름을 변경할 수 있어요.'],
};

export function readGuideState(userId, name) {
  try { return localStorage.getItem(`saida.guide.${userId}.${name}`) === 'seen'; }
  catch { return false; }
}

export function saveGuideState(userId, name) {
  try { localStorage.setItem(`saida.guide.${userId}.${name}`, 'seen'); }
  catch { /* Browsers can disable storage. */ }
}

export function PageTip({ userId, page }) {
  const [closed, setClosed] = useState(() => readGuideState(userId, page));
  if (closed || !pages[page]) return null;
  return <aside className="page-tip" aria-label={`${pages[page][0]} 도움말`}>
    <p>{pages[page][1]}</p>
    <button type="button" className="button ghost small" onClick={() => {
      saveGuideState(userId, page);
      setClosed(true);
    }}>안내 닫기</button>
  </aside>;
}

export default function Guide({ step, setStep, finish, project, openProjects, standalone = false }) {
  const canManage = ['owner', 'admin'].includes(project?.role);
  const stages = [
    ['프로젝트 만들기 또는 참여하기', '팀과 일할 공간을 만들거나 받은 초대 코드로 프로젝트에 참여하세요.'],
    [project && !canManage ? '팀원과 함께 시작하기' : '팀원 초대하기',
      !project ? '프로젝트를 만들거나 참여하면 팀원을 확인할 수 있어요.'
        : canManage ? '프로젝트 상세에서 초대 코드를 복사해 팀원에게 전달하세요.'
          : '프로젝트 상세에서 팀원을 확인하세요. 추가 초대는 프로젝트 소유자나 관리자에게 요청할 수 있어요.'],
    [project && !canManage ? '업무 목록 확인하기' : '첫 업무 등록하기',
      !project ? '첫 업무를 등록하려면 먼저 프로젝트를 만들거나 참여하세요.'
        : canManage ? '업무명과 마감일을 입력해 첫 업무를 등록하세요.'
          : '프로젝트 업무를 확인하거나 소유자와 관리자에게 새 업무 등록을 요청하세요.'],
  ];
  const [title, description] = stages[step];
  const panel = <section className="card panel onboarding-card" aria-label="시작 가이드">
    <PanelHeader title="시작 가이드" icon={<Mascot className="guide-mascot" />} action={<span className="tag">{step + 1} / 3</span>} />
    <div className="mt-3" aria-live="polite"><h3>{title}</h3><p>{description}</p></div>
    <div className="focus-actions">
      {step === 0 && !project && <>
        <button className="button secondary small" onClick={() => openProjects('create')}>새 프로젝트 만들기</button>
        <button className="button secondary small" onClick={() => openProjects('join')}>초대 코드로 참여</button>
      </>}
      {step === 0 && project && <button className="button secondary small" onClick={() => openProjects()}>프로젝트 선택</button>}
      {step > 0 && !project && <button className="button secondary small" onClick={() => setStep(0)}>프로젝트 단계로 돌아가기</button>}
      {step === 1 && project && <Link className="button secondary small" to="/app/project">{canManage ? '초대 코드 보기' : '팀원 보기'}</Link>}
      {step === 2 && project && <Link className="button secondary small" to={canManage ? '/app/tasks?new=1' : '/app/tasks'}>{canManage ? '업무 입력 열기' : '업무 목록 보기'}</Link>}
    </div>
    <div className="guide-controls">
      <button className="button ghost small" disabled={step === 0} onClick={() => setStep(step - 1)}>이전</button>
      <button className="button small" onClick={() => step === 2 ? finish() : setStep(step + 1)}>{step === 2 ? '완료' : '다음'}</button>
      <button className="button ghost small guide-skip" onClick={finish}>건너뛰기</button>
    </div>
  </section>;
  if (!standalone) return panel;
  return <main className="page">
    <h1 className="guide-heading">이용 가이드</h1>
    <div className="stack">
      {panel}
      <section className="card panel">
        <PanelHeader title="페이지별 도움말" />
        <ul className="list focus-list">{Object.entries(pages).map(([path, [label, help]]) => (
          <li key={path}><Link className="list-row focus-task" to={`/app/${path}`}><span className="list-copy"><strong>{label}</strong><small>{help}</small></span></Link></li>
        ))}</ul>
      </section>
    </div>
  </main>;
}
