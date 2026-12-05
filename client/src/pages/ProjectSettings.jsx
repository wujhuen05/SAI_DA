import { FolderOpen } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, dateTime, messageOf } from '../api.js';
import { projectRoles, useProjects } from '../session.js';
import { ErrorNotice, PageHeading, PanelHeader } from '../ui.jsx';

export default function ProjectSettings() {
  const { currentProject: project } = useProjects();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    api(`/api/projects/${project.id}/dashboard`, { signal: controller.signal }).then(setData)
      .catch((cause) => { if (!controller.signal.aborted) setError(messageOf(cause)); });
    return () => controller.abort();
  }, [project.id]);
  return <main className="page">
    <PageHeading title="프로젝트 상세" subtitle={project.name} />
    <ErrorNotice>{error}</ErrorNotice>
    {data ? <ProjectDetails project={project} data={data} /> : !error && <p role="status">프로젝트 정보를 불러오는 중…</p>}
  </main>;
}

function ProjectDetails({ project, data }) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  async function copyCode() {
    setCopyError('');
    try {
      await navigator.clipboard.writeText(project.inviteCode);
      setCopied(true);
    } catch (cause) {
      setCopyError(messageOf(cause));
    }
  }
  return (
    <section className="card panel">
      <header>
        <h2 className="card-title summary-heading">
          <FolderOpen className="section-icon" aria-hidden="true" strokeWidth={1.8} />
          프로젝트 정보와 활동 기록
        </h2>
      </header>
      <div className="stack mt-4">
        {project.description && <p>{project.description}</p>}
        {project.inviteCode && (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span>
              초대 코드 <code className="ml-1">{project.inviteCode}</code>
            </span>
            <button className="button secondary small" onClick={copyCode}>
              {copied ? '복사 완료' : '복사'}
            </button>
            <ErrorNotice>{copyError}</ErrorNotice>
          </div>
        )}
        <section>
          <h3 className="font-semibold">팀 참여 기록 · {project.memberCount}명</h3>
          {data.members.map((member) => (
            <details
              key={member.id ?? member.user_id}
              className="mt-2 rounded-lg border border-stone-200 p-3 text-sm"
            >
              <summary className="cursor-pointer">
                {member.display_name} · {projectRoles[member.role]}
              </summary>
              <p className="mt-2">
                담당 업무 {member.tasks_assigned}건 · 완료 {member.tasks_completed}건 · 제출{' '}
                {member.submissions}건 · 지각 {member.late_submissions}건 · 결정 승인{' '}
                {member.decision_approvals}건
              </p>
              {member.evidenceState === 'insufficient' && <p>확인 가능한 활동 근거가 부족합니다.</p>}
              <ul className="mt-2 text-stone-600">
                {member.taskEvidence.map((item) => (
                  <li key={item.id}>업무 · {item.title}</li>
                ))}
                {member.submissionEvidence.map((item, index) => (
                  <li key={index}>
                    제출 · {item.title} · {item.evidence} · {dateTime(item.submitted_at)}
                  </li>
                ))}
                {member.decisionEvidence.map((item, index) => (
                  <li key={index}>
                    결정 승인 · {item.title} · {dateTime(item.reviewed_at)}
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </section>
        {!!data.recordSpeakerActivity.length && (
          <section>
            <h3 className="font-semibold">저장된 기록의 화자 활동</h3>
            <p className="text-sm text-stone-600">기록의 화자명은 팀원 계정과 연결하지 않습니다.</p>
            <ul className="mt-2 text-sm">
              {data.recordSpeakerActivity.map((speaker) => (
                <li key={speaker.speaker}>
                  {speaker.speaker} · {speaker.message_count}개 · {dateTime(speaker.last_seen)} ·{' '}
                  {speaker.evidence.map(({ recordName }) => recordName).join(', ')}
                </li>
              ))}
            </ul>
          </section>
        )}
        <section>
          <div className="row">
            <h3 className="font-semibold">최근 기록과 결정</h3>
            <Link to="/app/records" className="text-sm font-semibold text-forest">
              기록 분석
            </Link>
          </div>
          <ul className="mt-2 text-sm text-stone-600">
            {data.recentRecords.map((record) => (
              <li key={`${record.source_kind}-${record.id}`}>
                {record.original_name} · {dateTime(record.created_at)}
              </li>
            ))}
            {data.recentDecisions.map((decision) => (
              <li key={decision.id}>
                승인 · {decision.title} · {dateTime(decision.reviewed_at)}
              </li>
            ))}
            {!data.recentRecords.length && !data.recentDecisions.length && (
              <li>아직 표시할 기록이 없습니다.</li>
            )}
          </ul>
        </section>
      </div>
    </section>
  );
}
