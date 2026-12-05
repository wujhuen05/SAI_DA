import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, json, messageOf } from '../api.js';
import { useAuth } from '../session.js';
import { ErrorNotice, PageHeading, PanelHeader } from '../ui.jsx';

export default function PersonalSettings() {
  return <main className="page">
    <PageHeading title="개인 설정" />
    <div className="stack">
      <DisplayNameForm />
      <section className="card panel">
        <PanelHeader title="카카오톡 알림과 계정 연결" action={<Link className="button secondary small" to="/app/settings">카카오 알림 관리</Link>} />
      </section>
    </div>
  </main>;
}

function DisplayNameForm() {
  const { user, setUser } = useAuth();
  const [displayName, setDisplayName] = useState(user.displayName);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const normalizedName = displayName.trim().normalize('NFC');
  const length = Array.from(normalizedName).length;

  async function save(event) {
    event.preventDefault();
    if (saving || !length || length > 80 || normalizedName === user.displayName) return;
    setSaving(true);
    setNotice('');
    setError('');
    try {
      const { user: updated } = await api('/api/auth/me', json('PATCH', { displayName }));
      setDisplayName(updated.displayName);
      setUser((current) => current?.id === updated.id ? { ...current, displayName: updated.displayName } : current);
      setNotice('표시 이름을 저장했어요.');
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setSaving(false);
    }
  }

  return <form className="card panel" onSubmit={save}>
    <PanelHeader title="표시 이름" />
    <label className="field mt-3">
      사이:다 표시 이름
      <input className="input" autoComplete="nickname" aria-describedby="display-name-hint" required
        value={displayName} disabled={saving} onChange={(event) => {
          setDisplayName(event.target.value);
          setNotice('');
          setError('');
        }} />
    </label>
    <p id="display-name-hint" className="text-sm mt-2">1~80자까지 입력할 수 있어요. 팀원에게도 이 이름이 표시됩니다.</p>
    {length > 80 && <ErrorNotice>표시 이름은 80자 이하여야 합니다.</ErrorNotice>}
    <ErrorNotice>{error}</ErrorNotice>
    {notice && <p className="notice" role="status">{notice}</p>}
    <button className="button mt-3" disabled={saving || !length || length > 80 || normalizedName === user.displayName}>
      {saving ? '저장 중…' : '표시 이름 저장'}
    </button>
  </form>;
}
