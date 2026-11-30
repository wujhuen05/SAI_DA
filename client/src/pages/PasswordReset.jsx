import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, json, messageOf } from '../api.js';
import { useAuth } from '../session.js';
import { BRAND, ErrorNotice, PageHeading } from '../ui.jsx';

function ResetLayout({ title, children }) {
  return (
    <main className="auth-form-wrap min-h-screen">
      <section className="card w-full max-w-md">
        <Link to="/login" className="brand">
          <img src={BRAND} alt="사이:다" />
        </Link>
        <PageHeading title={title} />
        {children}
      </section>
    </main>
  );
}

export function ForgotPassword() {
  const [delivery, setDelivery] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    const email = new FormData(event.currentTarget).get('email');
    setBusy(true);
    setError('');
    try {
      const result = await api('/api/auth/password-reset/request', json('POST', { email }));
      setDelivery(result.delivery);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ResetLayout title={delivery ? '요청 안내' : '비밀번호 재설정'}>
      {delivery ? (
        <p className="notice" role="status">
          {delivery === 'console'
            ? '로컬 개발 요청입니다. 이메일은 발송하지 않습니다. 등록된 테스트 계정의 링크는 개발 서버의 발송 작업자 콘솔에서 확인해 주세요.'
            : '요청을 접수했습니다. 가입된 주소라면 받은편지함과 스팸함에서 재설정 안내를 확인해 주세요.'}
        </p>
      ) : (
        <form className="grid gap-4" onSubmit={submit}>
          <label className="field">
            가입 이메일
            <input
              className="input"
              name="email"
              type="email"
              autoComplete="email"
              maxLength={254}
              required
            />
          </label>
          <ErrorNotice>{error}</ErrorNotice>
          <button className="button" disabled={busy}>
            {busy ? '요청 중…' : '재설정 요청'}
          </button>
        </form>
      )}
      <Link className="button ghost mt-4" to="/login">
        로그인으로 돌아가기
      </Link>
    </ResetLayout>
  );
}

export function ResetPassword() {
  const { setUser } = useAuth();
  const navigate = useNavigate();
  const [token] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('token'));
  const [error, setError] = useState('');
  const [invalid, setInvalid] = useState(!/^[A-Za-z0-9_-]{43}$/.test(token ?? ''));
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const password = form.get('password');
    if (password !== form.get('confirmation')) {
      setError('새 비밀번호가 서로 일치하지 않습니다.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api('/api/auth/password-reset/confirm', json('POST', { token, password }));
      setUser(null);
      navigate('/login', { replace: true, state: { passwordReset: true } });
    } catch (cause) {
      setError(messageOf(cause));
      if (cause.code === 'INVALID_RESET_TOKEN') setInvalid(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <ResetLayout title="새 비밀번호 설정">
      {invalid ? (
        <>
          <ErrorNotice>{error || '재설정 링크가 올바르지 않습니다.'}</ErrorNotice>
          <Link className="button mt-4" to="/forgot-password" replace>
            다시 요청하기
          </Link>
        </>
      ) : (
        <form className="grid gap-4" onSubmit={submit}>
          <p className="text-sm text-stone-600">비밀번호를 변경하면 기존 로그인 세션이 종료됩니다.</p>
          <label className="field">
            새 비밀번호
            <input
              className="input"
              name="password"
              type="password"
              autoComplete="new-password"
              minLength={12}
              maxLength={128}
              required
            />
            <small className="font-normal text-stone-600">12자 이상</small>
          </label>
          <label className="field">
            새 비밀번호 확인
            <input
              className="input"
              name="confirmation"
              type="password"
              autoComplete="new-password"
              minLength={12}
              maxLength={128}
              required
            />
          </label>
          <ErrorNotice>{error}</ErrorNotice>
          <button className="button" disabled={busy}>
            {busy ? '변경 중…' : '비밀번호 변경'}
          </button>
        </form>
      )}
    </ResetLayout>
  );
}
