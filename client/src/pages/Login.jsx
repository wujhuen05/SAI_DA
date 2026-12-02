import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api, json, messageOf } from '../api.js';
import { useAuth } from '../session.js';
import { BRAND } from '../ui.jsx';

export default function LoginPage({ initialNotice = '' }) {
  const { setUser } = useAuth();
  const navigate = useNavigate();
  const { state, search } = useLocation();
  const kakaoError = new URLSearchParams(search).get('kakaoError');
  const [register, setRegister] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(
    state?.passwordReset
      ? '비밀번호가 변경되었습니다. 새 비밀번호로 로그인해 주세요.'
      : initialNotice || kakaoErrorMessage(kakaoError),
  );
  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const formElement = event.currentTarget;
    const form = Object.fromEntries(new FormData(formElement));
    try {
      const result = await api(`/api/auth/${register ? 'register' : 'login'}`, json('POST', form));
      setUser(result.user);
      navigate('/app/home', { replace: true });
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }
  async function startKakaoLogin() {
    setBusy(true);
    setError('');
    try {
      const { authorizationUrl } = await api('/api/auth/kakao', { method: 'POST' });
      window.location.assign(authorizationUrl);
    } catch (cause) {
      setError(messageOf(cause));
      setBusy(false);
    }
  }
  return (
    <main className="auth-page">
      <section className="auth-brand-panel">
        <img src={BRAND} className="auth-logo" alt="사이:다" />
        <div className="auth-promise">
          <h1>
            흩어진 대화는 잇고,
            <br />
            못다 한 말은 전하다.
          </h1>
          <p>팀의 업무와 기록을 한곳에서 확인하고, 서로의 생각을 안전하게 나눠 보세요.</p>
        </div>
      </section>
      <section className="auth-form-wrap">
        <form className="auth-form" onSubmit={submit}>
          <div>
            <h2>{register ? '계정 만들기' : '다시 만나요'}</h2>
            <p className="page-subtitle">
              {register
                ? '팀과 함께 쓸 계정을 만들어 주세요.'
                : '계정에 로그인해 프로젝트를 이어가세요.'}
            </p>
          </div>
          {register && (
            <label className="field">
              이름
              <input className="input" name="displayName" maxLength="80" autoComplete="name" required />
            </label>
          )}
          <label className="field">
            이메일
            <input className="input" name="email" type="email" autoComplete="email" required />
          </label>
          <label className="field">
            비밀번호
            <input
              className="input"
              name="password"
              type="password"
              minLength="12"
              maxLength="128"
              autoComplete={register ? 'new-password' : 'current-password'}
              required
            />
            {register && <small className="font-normal text-stone-500">12자 이상</small>}
          </label>
          {!register && (
            <Link
              className="w-fit text-sm font-medium text-forest underline underline-offset-4"
              to="/forgot-password"
            >
              비밀번호를 잊으셨나요?
            </Link>
          )}
          {notice && <p className="notice">{notice}</p>}
          {error && (
            <p className="notice error" role="alert">
              {error}
            </p>
          )}
          <button className="button w-full" disabled={busy}>
            {busy ? '처리 중…' : register ? '회원가입' : '로그인'}
          </button>
          <div className="auth-divider" aria-hidden="true">또는</div>
          <button className="button kakao w-full" type="button" disabled={busy} onClick={startKakaoLogin}>
            카카오로 계속하기
          </button>
          <button
            className="button secondary w-full"
            type="button"
            onClick={() => {
              setRegister(!register);
              setError('');
              setNotice('');
            }}
          >
            {register ? '이미 계정이 있어요 · 로그인' : '처음 오셨나요? 회원가입'}
          </button>
        </form>
      </section>
    </main>
  );
}

function kakaoErrorMessage(code) {
  const messages = {
    not_configured: '카카오 로그인이 아직 설정되지 않았습니다.',
    session_unavailable: '로그인 세션을 사용할 수 없습니다. 잠시 후 다시 시도해 주세요.',
    link_login_required: '먼저 사이:다 계정에 로그인한 뒤 카카오 계정을 연결해 주세요.',
    invalid_state: '로그인 요청이 만료되었거나 확인되지 않았습니다. 다시 시도해 주세요.',
    cancelled: '카카오 로그인을 취소했습니다.',
    account_in_use: '이 카카오 계정은 다른 사이:다 계정에 연결되어 있습니다.',
    email_exists: '이메일이 같은 기존 계정이 있습니다. 이메일로 로그인한 뒤 프로필에서 카카오 계정을 연결해 주세요. 자동 연결하지 않았습니다.',
    migration_required: '카카오 계정 연결을 위한 DB 마이그레이션이 먼저 필요합니다.',
    unavailable: '카카오 로그인을 완료하지 못했습니다. 설정을 확인한 뒤 다시 시도해 주세요.'
  };
  return messages[code] || '';
}
