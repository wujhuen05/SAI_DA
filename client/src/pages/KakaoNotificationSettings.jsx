import { Bell, BellOff, ShieldCheck } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { api, json, messageOf } from '../api.js';
import { useAuth } from '../session.js';
import { ErrorNotice, PageHeading } from '../ui.jsx';

const initialSettings = {
  notificationsEnabled: false,
  assignmentEnabled: false,
  deadlineEnabled: false,
  projectEnabled: false,
  letterEnabled: false,
  quietHoursEnabled: false,
  quietStart: '22:00',
  quietEnd: '08:00',
};

const messageErrors = {
  invalid_state: '동의 요청을 확인하지 못했습니다. 다시 시작해 주세요.',
  cancelled: '카카오 메시지 동의가 취소되었습니다.',
  account_mismatch: '연결된 카카오 계정과 다른 계정으로 인증했습니다. 연결된 계정으로 다시 시도해 주세요.',
  consent_missing: '메시지 전송 동의가 확인되지 않았습니다. 카카오 동의 화면에서 허용해 주세요.',
  migration_required: '알림 설정 DB 마이그레이션이 필요합니다.',
  encryption_not_configured: '서버 토큰 암호화 설정이 없어 메시지 동의를 저장할 수 없습니다.',
  login_required: '사이:다에 다시 로그인해 주세요.',
  unavailable: '카카오 동의 상태를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.',
};

const nicknameErrors = {
  invalid_state: '닉네임 적용 요청이 만료되었습니다. 다시 시도해 주세요.',
  cancelled: '카카오 닉네임 적용을 취소했습니다.',
  login_required: '사이:다에 다시 로그인한 뒤 닉네임 적용을 시작해 주세요.',
  account_mismatch: '사이:다에 연결된 카카오 계정으로 다시 시도해 주세요.',
  nickname_missing: '카카오에서 닉네임을 받지 못했습니다. 닉네임 동의 여부를 확인해 주세요.',
  profile_changed: '요청 중에 표시 이름이나 카카오 연결이 바뀌어 현재 이름을 유지했습니다.',
  unavailable: '카카오 닉네임을 가져오지 못했습니다. 계속 발생하면 관리자에게 닉네임 동의항목 확인을 요청해 주세요.',
};

const reasonLabels = {
  account_not_linked: '카카오 계정 연결이 필요합니다.',
  message_consent_required: '카카오 메시지 전송 동의가 필요합니다.',
  token_encryption_not_configured: '서버 토큰 암호화 키 설정이 필요합니다.',
  refresh_token_required: '장기 알림을 위한 갱신 토큰이 없습니다.',
  refresh_token_expired: '카카오 동의를 다시 받아야 합니다.',
  notifications_disabled: '카카오톡 알림이 꺼져 있습니다.',
  sending_disabled: '실제 전송은 현재 비활성화되어 있습니다.',
};

export default function KakaoNotificationSettings({ onLinkKakao, onAccountChanged }) {
  const { search } = useLocation();
  const { user } = useAuth();
  const [data, setData] = useState(null);
  const [settings, setSettings] = useState(initialSettings);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const params = new URLSearchParams(search);

  async function load(signal) {
    setLoading(true);
    setError('');
    try {
      const result = await api('/api/kakao-notifications', { signal });
      setData(result);
      setSettings({ ...initialSettings, ...result.settings });
    } catch (cause) {
      if (!signal?.aborted) setError(messageOf(cause));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (params.get('kakaoMessage') === 'connected') setNotice('카카오 메시지 동의를 확인하고 토큰을 안전하게 저장했습니다. 실제 메시지는 발송되지 않습니다.');
    const errorCode = params.get('kakaoMessageError');
    if (errorCode) setError(messageErrors[errorCode] || '카카오 메시지 연동을 완료하지 못했습니다.');
    if (params.get('kakaoNickname') === 'updated') setNotice('카카오 닉네임을 표시 이름으로 적용했습니다.');
    const nicknameError = params.get('kakaoNicknameError');
    if (nicknameError) setError(nicknameErrors[nicknameError] || nicknameErrors.unavailable);
  }, [search]);

  async function saveSettings(event) {
    event.preventDefault();
    setBusy('settings');
    setError('');
    setNotice('');
    try {
      const result = await api('/api/kakao-notifications/settings', json('PUT', settings));
      setData(result);
      setSettings({ ...initialSettings, ...result.settings });
      setNotice('알림 설정을 저장했습니다. 실제 전송은 비활성화 상태입니다.');
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy('');
    }
  }

  async function connectMessageConsent() {
    setBusy('consent');
    setError('');
    try {
      const { authorizationUrl } = await api('/api/auth/kakao/message-consent', { method: 'POST' });
      window.location.assign(authorizationUrl);
    } catch (cause) {
      setError(messageOf(cause));
      setBusy('');
    }
  }

  async function importNickname() {
    setBusy('nickname');
    setError('');
    setNotice('');
    try {
      const { authorizationUrl } = await api('/api/auth/kakao/nickname', { method: 'POST' });
      window.location.assign(authorizationUrl);
    } catch (cause) {
      setError(messageOf(cause));
      setBusy('');
    }
  }

  async function disconnectMessaging() {
    if (!window.confirm('카카오 메시지 토큰을 지우고 알림 설정을 끌까요? 카카오 로그인 연결은 유지됩니다.')) return;
    setBusy('revoke');
    setError('');
    setNotice('');
    try {
      const result = await api('/api/kakao-notifications/revoke-consent', { method: 'POST' });
      await load();
      setNotice(result.providerConsentRevoked
        ? '카카오 메시지 동의를 철회하고 저장된 토큰을 삭제했습니다. 카카오 로그인 연결은 유지됩니다.'
        : '서버에 저장된 카카오 메시지 토큰을 삭제했습니다. 카카오 측 동의 철회는 확인되지 않아 Developers에서 별도로 확인해 주세요.');
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy('');
    }
  }

  async function disconnectAccount() {
    if (!window.confirm('사이:다에 저장된 카카오 연결과 알림 토큰을 삭제할까요? 프로젝트와 업무 데이터는 유지됩니다. Kakao 앱 연결 자체는 Kakao 계정 설정에서 관리됩니다.')) return;
    setBusy('account');
    setError('');
    setNotice('');
    try {
      const result = await api('/api/auth/kakao/link', { method: 'DELETE' });
      await onAccountChanged?.();
      await load();
      setNotice(result.providerConsentRevoked
        ? '사이:다 계정 연결과 talk_message 동의를 해제했습니다. Kakao 앱 연결 자체는 남아 있을 수 있습니다. 기존 프로젝트와 업무 데이터는 유지됩니다.'
        : '사이:다 계정 연결과 저장 토큰을 삭제했습니다. Kakao 측 동의 철회는 확인되지 않았으며, Kakao 앱 연결은 Kakao 계정 설정에서 관리할 수 있습니다. 기존 데이터는 유지됩니다.');
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy('');
    }
  }

  function update(field, value) {
    setSettings((current) => ({ ...current, [field]: value }));
  }

  const status = data?.delivery;
  const outbox = data?.outbox || {};

  return (
    <main className="page kakao-settings-page">
      <PageHeading title="카카오톡 알림" />
      <p className="page-subtitle">원하는 업무 소식만 선택할 수 있어요. 설정은 저장되지만 이 단계에서는 실제 카카오톡이 발송되지 않습니다.</p>
      <ErrorNotice>{error}</ErrorNotice>
      {notice && <p className="notice" role="status">{notice}</p>}
      {user?.kakaoLinked && user.displayName === '카카오 사용자' && (
        <section className="card panel" aria-labelledby="kakao-nickname-title">
          <h2 className="card-title" id="kakao-nickname-title">표시 이름</h2>
          <p className="card-description">연결된 카카오 계정의 닉네임으로 기본 표시 이름을 한 번 변경할 수 있습니다.</p>
          <button className="button secondary mt-3" type="button" disabled={busy !== ''} onClick={importNickname}>
            {busy === 'nickname' ? '카카오로 이동 중…' : '카카오 닉네임 적용'}
          </button>
        </section>
      )}
      {loading && !data && <p role="status">알림 설정을 불러오는 중…</p>}
      {data && (
        <div className="kakao-settings-stack">
          <section className="card panel kakao-status-card" aria-labelledby="kakao-connection-title">
            <div className="kakao-status-heading">
              <div className="kakao-status-icon" aria-hidden="true"><Bell size={20} /></div>
              <div>
                <h2 className="card-title" id="kakao-connection-title">카카오 연결 상태</h2>
                <p className="card-description">사이:다 로그인 연결과 메시지 전송 동의는 별도로 관리합니다.</p>
              </div>
            </div>
            <dl className="kakao-status-list">
              <StatusRow label="카카오 계정 연결" value={data.settings.accountLinked ? '연결됨' : '연결되지 않음'} good={data.settings.accountLinked} />
              <StatusRow label="메시지 전송 동의" value={data.settings.messageConsentGranted ? '동의 확인됨' : '동의 없음'} good={data.settings.messageConsentGranted} />
              <StatusRow label="카카오톡 알림" value={status?.enabled ? '전송 기능 켜짐 · 자동 발송 연결 안 됨' : '준비 중 · 실제 전송 꺼짐'} good={false} />
              <StatusRow label="서버 토큰 암호화" value={status?.tokenEncryptionConfigured ? '설정됨' : '설정 필요'} good={status?.tokenEncryptionConfigured} />
              <StatusRow label="로그아웃 시 토큰 갱신 조건" value={status?.backgroundReady ? '토큰 조건 충족' : '준비되지 않음'} good={status?.backgroundReady} />
            </dl>
            <p className="kakao-help">토큰 갱신 조건은 인증 토큰을 새로 받을 수 있는 상태만 뜻합니다. Kakao 메시지 API가 서비스의 자동 사용자 알림을 허용한다는 뜻은 아닙니다.</p>
            {status?.reason && <p className="notice warning">{reasonLabels[status.reason] || '현재 발송 조건을 충족하지 않았습니다.'}</p>}
            {!data.settings.accountLinked ? (
              <button className="button kakao-settings-action" type="button" disabled={busy !== ''} onClick={onLinkKakao}>
                카카오 계정 연결
              </button>
            ) : (
              <div className="kakao-connection-actions">
                <button className="button kakao-settings-action" type="button" disabled={busy !== '' || !status?.tokenEncryptionConfigured} onClick={connectMessageConsent}>
                  {busy === 'consent' ? '카카오로 이동 중…' : data.settings.messageConsentGranted ? '메시지 동의 다시 확인' : '메시지 전송 동의 연결'}
                </button>
                {data.settings.messageConsentGranted && (
                  <button className="button secondary" type="button" disabled={busy !== ''} onClick={disconnectMessaging}>
                    {busy === 'revoke' ? '연결 해제 중…' : '알림 연결 해제'}
                  </button>
                )}
                <button className="button secondary" type="button" disabled={busy !== ''} onClick={disconnectAccount}>
                  {busy === 'account' ? '연결 해제 중…' : '사이:다 계정 연결 해제'}
                </button>
              </div>
            )}
            {!status?.tokenEncryptionConfigured && <p className="kakao-help">관리자가 KAKAO_TOKEN_ENCRYPTION_KEY를 설정해야 메시지 동의를 저장할 수 있습니다.</p>}
          </section>

          <form className="card panel kakao-preferences" onSubmit={saveSettings}>
            <div className="kakao-preferences-heading">
              <div>
                <h2 className="card-title">받고 싶은 알림</h2>
                <p className="card-description">기본 알림을 켠 뒤 원하는 항목을 선택하세요.</p>
              </div>
              <label className="kakao-master-toggle">
                <input type="checkbox" checked={settings.notificationsEnabled} onChange={(event) => update('notificationsEnabled', event.target.checked)} />
                <span>{settings.notificationsEnabled ? '설정 켬' : '설정 끔'}</span>
              </label>
            </div>
            <fieldset className="kakao-category-list" disabled={busy === 'settings'}>
              <legend className="sr-only">카카오톡 알림 종류</legend>
              <PreferenceRow title="새 업무 배정" description="나에게 업무가 배정될 때" checked={settings.assignmentEnabled} onChange={(value) => update('assignmentEnabled', value)} />
              <PreferenceRow title="마감 리마인드" description="마감 임박 또는 마감 초과 소식" checked={settings.deadlineEnabled} onChange={(value) => update('deadlineEnabled', value)} />
              <PreferenceRow title="프로젝트 일정" description="로드맵 일정 소식" checked={settings.projectEnabled} onChange={(value) => update('projectEnabled', value)} />
              <PreferenceRow title="마음의 편지 도착" description="편지 내용이나 발신자 없이 도착 사실만 알림" checked={settings.letterEnabled} onChange={(value) => update('letterEnabled', value)} />
            </fieldset>
            <div className="kakao-quiet-hours">
              <label className="kakao-check-row">
                <input type="checkbox" checked={settings.quietHoursEnabled} onChange={(event) => update('quietHoursEnabled', event.target.checked)} />
                <span><strong>야간 알림 제한</strong><small>선택한 시간에는 발송 후보를 대기시킵니다.</small></span>
              </label>
              <div className="kakao-time-range">
                <label>시작 <input type="time" value={settings.quietStart} disabled={!settings.quietHoursEnabled} onChange={(event) => update('quietStart', event.target.value)} /></label>
                <label>종료 <input type="time" value={settings.quietEnd} disabled={!settings.quietHoursEnabled} onChange={(event) => update('quietEnd', event.target.value)} /></label>
                <span>한국 시간</span>
              </div>
            </div>
            <button className="button" type="submit" disabled={busy === 'settings'}>
              {busy === 'settings' ? '저장 중…' : '알림 설정 저장'}
            </button>
          </form>

          <section className="card panel kakao-privacy-note">
            <ShieldCheck size={19} aria-hidden="true" />
            <div><h2 className="card-title">개인정보 보호</h2><p>마음의 편지 알림은 도착 사실만 전달합니다. 편지 원문, 다듬은 문안, 발신자 정보는 카카오톡 메시지와 발송 후보에 저장하지 않습니다. 내용은 로그인 후 사이:다 편지함에서 확인해 주세요.</p></div>
          </section>

          <section className="kakao-outbox-summary" aria-label="발송 요청 후보 상태">
            <h2>전송 상태</h2>
            <p><BellOff size={15} aria-hidden="true" /> 자동 발송 연결 안 됨 · 이 화면은 발송 완료로 표시하지 않습니다.</p>
            <div className="kakao-counts">
              <span>대기 후보 <strong>{outbox.candidate || 0}</strong></span>
              <span>조건 미충족 <strong>{outbox.blocked || 0}</strong></span>
              <span>실패 기록 <strong>{outbox.failed || 0}</strong></span>
            </div>
          </section>
        </div>
      )}
    </main>
  );
}

function StatusRow({ label, value, good }) {
  return <div className="kakao-status-row"><dt>{label}</dt><dd className={good ? 'is-good' : ''}>{value}</dd></div>;
}

function PreferenceRow({ title, description, checked, onChange }) {
  return (
    <label className="kakao-preference-row">
      <span><strong>{title}</strong><small>{description}</small></span>
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
    </label>
  );
}
