import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api, json, messageOf } from '../api.js';
import { useAuth } from '../session.js';
import { BrandLogo, Mascot } from '../ui.jsx';

export default function LoginPage({ initialNotice = '' }) {
  const { setUser } = useAuth();
  const navigate = useNavigate();
  const { state, search } = useLocation();
  const kakaoError = new URLSearchParams(search).get('kakaoError');
  const [register, setRegister] = useState(false);
  const [busy, setBusy] = useState(false);
  const [busyKind, setBusyKind] = useState('');
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [mascotMood, setMascotMood] = useState(kakaoError ? 'difficulty' : 'default');
  const [notice, setNotice] = useState(
    state?.passwordReset
      ? '비밀번호가 변경되었습니다. 새 비밀번호로 로그인해 주세요.'
      : initialNotice || kakaoErrorMessage(kakaoError),
  );
  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setBusyKind('form');
    setError('');
    setSuccessMessage('');
    const formElement = event.currentTarget;
    const form = Object.fromEntries(new FormData(formElement));
    try {
      const result = await api(`/api/auth/${register ? 'register' : 'login'}`, json('POST', form));
      setMascotMood('good');
      setSuccessMessage(register ? '새 계정이 준비됐어요. 함께할 프로젝트를 살펴봐요!' : '다시 만나 반가워요. 워크스페이스를 열고 있어요!');
      await new Promise((resolve) => window.setTimeout(resolve, 420));
      setUser(result.user);
      navigate('/app/home', { replace: true });
    } catch (cause) {
      setMascotMood('difficulty');
      setError(messageOf(cause));
    } finally {
      setBusy(false);
      setBusyKind('');
    }
  }
  async function startKakaoLogin() {
    setBusy(true);
    setBusyKind('kakao');
    setError('');
    setSuccessMessage('카카오 로그인 화면으로 이동할게요.');
    setMascotMood('saying');
    try {
      const { authorizationUrl } = await api('/api/auth/kakao', { method: 'POST' });
      window.location.assign(authorizationUrl);
    } catch (cause) {
      setMascotMood('difficulty');
      setSuccessMessage('');
      setError(messageOf(cause));
      setBusy(false);
      setBusyKind('');
    }
  }
  const mascotMessage = error
    ? '로그인이 잘되지 않았어요. 입력 내용을 함께 확인해 볼까요?'
    : successMessage || (notice
      ? '계정 확인을 마치면 바로 프로젝트로 이어갈게요.'
      : '사이:다에 오신 걸 환영해요! 함께할 프로젝트를 시작해 볼까요?');

  return (
    <main className="auth-page">
      <section className="auth-brand-panel" aria-label="사이:다 소개">
        <div className="auth-brand-header">
          <BrandLogo className="auth-logo" />
          <span className="auth-brand-version">RETRO WORKSPACE <b>2.0</b></span>
        </div>

        <div className="auth-brand-content">
          <div className="auth-promise">
            <p className="auth-kicker"><span aria-hidden="true" /> TEAM QUEST · 01</p>
            <h1>
              흩어진 대화는 잇고,
              <br />
              못다 한 말은 전하다.
            </h1>
            <p>프로젝트와 업무, 서로의 마음을 한곳에서 이어 보세요.</p>
          </div>

          <div className="auth-stage">
            <div className="auth-pixel-ground" aria-hidden="true">
              <span className="auth-pixel-spark auth-pixel-spark-one" />
              <span className="auth-pixel-spark auth-pixel-spark-two" />
              <span className="auth-stage-marker">SAVE POINT <b>01</b></span>
            </div>
            <Mascot
              className="auth-mascot-image"
              wrapperClassName="auth-mascot-trigger"
              mood={mascotMood}
              motion={mascotMood !== 'default'}
              idle={mascotMood === 'default'}
              interactive
            />
            <div className={`auth-dialogue${mascotMood === 'difficulty' ? ' is-error' : ''}${mascotMood === 'good' ? ' is-success' : ''}`} role="status" aria-live="polite">
              <span className="auth-dialogue-name">사이:다 가이드</span>
              <p>{mascotMessage}</p>
            </div>
          </div>

          <div className="auth-feature-row" aria-label="사이:다 주요 기능">
            <span><i aria-hidden="true" /> 프로젝트</span>
            <span><i aria-hidden="true" /> 업무와 기록</span>
            <span><i aria-hidden="true" /> 마음의 편지</span>
          </div>
        </div>
      </section>

      <section className="auth-form-wrap">
        <div className="auth-card">
          <div className="auth-card-top">
            <span className="auth-card-kicker"><i aria-hidden="true" /> 사이:다 계정</span>
            <span className="auth-card-stage">{register ? 'NEW ACCOUNT · 01' : 'SIGN IN · 01'}</span>
          </div>
          <form className="auth-form" onSubmit={submit}>
            <header className="auth-form-heading">
              <h2>{register ? '계정 만들기' : '다시 만나요'}</h2>
              <p>{register ? '팀과 함께 쓸 계정을 만들어 주세요.' : '로그인하고 프로젝트를 이어가세요.'}</p>
            </header>
            {register && (
              <label className="field auth-field">
                이름
                <input className="input auth-input" name="displayName" maxLength="80" autoComplete="name" placeholder="이름을 입력해 주세요" required />
              </label>
            )}
            <label className="field auth-field">
              이메일
              <input className="input auth-input" name="email" type="email" autoComplete="email" placeholder="name@example.com" required />
            </label>
            <label className="field auth-field">
              비밀번호
              <input
                className="input auth-input"
                name="password"
                type="password"
                minLength="12"
                maxLength="128"
                autoComplete={register ? 'new-password' : 'current-password'}
                placeholder={register ? '12자 이상 입력해 주세요' : '비밀번호를 입력해 주세요'}
                required
              />
              {register && <small>12자 이상</small>}
            </label>
            {!register && (
              <Link className="auth-forgot" to="/forgot-password">
                비밀번호를 잊으셨나요?<span aria-hidden="true">↗</span>
              </Link>
            )}
            {notice && <p className="notice auth-notice" role="status">{notice}</p>}
            {error && <p className="notice error auth-notice" role="alert">{error}</p>}
            <button className="button auth-submit" disabled={busy} aria-busy={busyKind === 'form'}>
              {busyKind === 'form' && <span className="auth-spinner" aria-hidden="true" />}
              {busyKind === 'form'
                ? (successMessage ? '환영하고 있어요…' : '로그인 확인 중…')
                : register ? '계정 만들기' : '로그인'}
              {!busy && <span className="auth-submit-arrow" aria-hidden="true">→</span>}
            </button>
            <div className="auth-divider"><span>또는</span></div>
            <button className="auth-kakao" type="button" disabled={busy} aria-busy={busyKind === 'kakao'} onClick={startKakaoLogin}>
              {busyKind === 'kakao' && <span className="auth-spinner auth-spinner-kakao" aria-hidden="true" />}
              <KakaoLoginSymbol />
              <span>{busyKind === 'kakao' ? '카카오 연결 중…' : '카카오 로그인'}</span>
            </button>
            <div className="auth-register-row">
              <span>{register ? '이미 계정이 있나요?' : '처음 오셨나요?'}</span>
              <button
                className="auth-register-link"
                type="button"
                disabled={busy}
                onClick={() => {
                  setRegister(!register);
                  setError('');
                  setSuccessMessage('');
                  setNotice('');
                  setMascotMood('default');
                }}
              >
                {register ? '로그인하기' : '회원가입'}
              </button>
            </div>
          </form>
          <p className="auth-card-footnote"><span aria-hidden="true">✦</span> 당신의 프로젝트와 기록은 안전하게 보관돼요.</p>
        </div>
        <p className="auth-legal-note">계속하면 사이:다의 프로젝트와 업무 공간으로 이동합니다.</p>
      </section>
    </main>
  );
}

function KakaoLoginSymbol() {
  return (
    <svg className="auth-kakao-symbol" viewBox="61.5 16.5 13 13" aria-hidden="true" focusable="false">
      <path
        d="M68.001 16.5225C64.4222 16.5225 61.5225 19.0037 61.5225 22.0641C61.5225 24.0312 62.7219 25.7596 64.5292 26.7423L63.9181 29.2113C63.8954 29.285 63.9132 29.364 63.9619 29.4184C63.9975 29.457 64.0461 29.478 64.0931 29.478C64.1337 29.478 64.1742 29.464 64.2082 29.4341L66.834 27.5144C67.2117 27.5723 67.6007 27.6039 67.9994 27.6039C71.5767 27.6039 74.478 25.1226 74.478 22.0623C74.478 19.002 71.5783 16.5225 68.001 16.5225Z"
        fill="#191919"
      />
    </svg>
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
