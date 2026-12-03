import React, { useEffect, useState } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { api, messageOf } from './api.js';
import { AuthContext } from './session.js';
import Workspace from './Workspace.jsx';
import Login from './pages/Login.jsx';
import { ForgotPassword, ResetPassword } from './pages/PasswordReset.jsx';
import { MotionBackground, PageTransition } from './ui.jsx';

export default function App() {
  const { pathname } = useLocation();
  const [user, updateUser] = useState(undefined);
  const [authError, setAuthError] = useState('');
  const [expired, setExpired] = useState(false);

  function setUser(current) {
    setExpired(false);
    setAuthError('');
    updateUser(current);
  }

  useEffect(() => {
    const controller = new AbortController();
    api('/api/auth/me', { signal: controller.signal })
      .then(({ user: current }) => updateUser(current))
      .catch((error) => {
        if (controller.signal.aborted) return;
        if (error.status !== 401) setAuthError(messageOf(error));
        if (error.status === 401 && window.location.pathname.startsWith('/app')) setExpired(true);
        updateUser(null);
      });
    function expire() {
      setExpired(true);
      updateUser(null);
    }
    window.addEventListener('saida:session-expired', expire);
    return () => {
      controller.abort();
      window.removeEventListener('saida:session-expired', expire);
    };
  }, []);

  if (user === undefined)
    return (
      <>
        <MotionBackground variant="auth" />
        <PageTransition>
          <main className="min-h-screen grid place-items-center" role="status">
            로그인 상태를 확인하고 있어요…
          </main>
        </PageTransition>
      </>
    );

  return (
    <AuthContext.Provider value={{ user, setUser }}>
      {!pathname.startsWith('/app') && <MotionBackground variant="auth" />}
      <Routes>
        <Route
          path="/login"
          element={
            user ? (
              <Navigate to="/app/home" replace />
            ) : (
              <PageTransition key={pathname}>
                <Login initialNotice={authError || (expired ? '세션에 다시 로그인해 주세요.' : '')} />
              </PageTransition>
            )
          }
        />
        <Route
          path="/forgot-password"
          element={
            <PageTransition key={pathname}>
              <ForgotPassword />
            </PageTransition>
          }
        />
        <Route
          path="/reset-password"
          element={
            <PageTransition key={pathname}>
              <ResetPassword />
            </PageTransition>
          }
        />
        <Route
          path="/app/*"
          element={user ? <Workspace key={user.id} /> : <Navigate to="/login" replace />}
        />
        <Route path="*" element={<Navigate to={user ? '/app/home' : '/login'} replace />} />
      </Routes>
    </AuthContext.Provider>
  );
}
