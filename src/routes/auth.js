const { Router } = require('express');
const argon2 = require('argon2');
const rateLimit = require('express-rate-limit');
const { validPassword, hashPassword } = require('../auth/password');
const { queueReset, resetPassword } = require('../auth/password-reset');
const { resetDeliveryConfig } = require('../auth/reset-delivery');
const { requirePool } = require('../db/pool');
const { requireAuthSetup, requireAuth, handleDatabaseError } = require('../middleware/auth');

const router = Router();
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validString(value, maximum) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maximum;
}

function startSession(request, userId) {
  return new Promise((resolve, reject) => {
    request.session.regenerate((error) => {
      if (error) return reject(error);
      request.session.userId = userId;
      request.session.save((saveError) => saveError ? reject(saveError) : resolve());
    });
  });
}

function clearSessionCookie(response) {
  response.clearCookie('saida.sid', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL),
    path: '/'
  });
}

router.use(requireAuthSetup);

router.post('/register', async (request, response) => {
  const { displayName, email, password } = request.body || {};
  if (!validString(displayName, 80) || !validString(email, 254) || !emailPattern.test(email.trim())) {
    return response.status(400).json({ error: 'INVALID_INPUT', message: '이름과 유효한 이메일을 입력해 주세요.' });
  }
  if (!validPassword(password)) {
    return response.status(400).json({ error: 'INVALID_PASSWORD', message: '비밀번호는 12자 이상 128자 이하로 입력해 주세요.' });
  }

  const normalizedEmail = email.trim().toLowerCase();
  try {
    const passwordHash = await hashPassword(password);
    const result = await requirePool().query(
      'INSERT INTO users (email, display_name, password_hash) VALUES ($1, $2, $3) RETURNING id, email, display_name',
      [normalizedEmail, displayName.trim(), passwordHash]
    );
    const user = result.rows[0];
    await startSession(request, user.id);
    response.status(201).json({ user: { id: user.id, email: user.email, displayName: user.display_name } });
  } catch (error) {
    if (error.code === '23505') {
      return response.status(409).json({ error: 'EMAIL_IN_USE', message: '이미 가입된 이메일입니다.' });
    }
    handleDatabaseError(error, response);
  }
});

router.post('/login', async (request, response) => {
  const { email, password } = request.body || {};
  if (!validString(email, 254) || !emailPattern.test(email.trim()) || typeof password !== 'string' || password.length > 128) {
    return response.status(400).json({ error: 'INVALID_INPUT', message: '이메일과 비밀번호를 확인해 주세요.' });
  }

  try {
    const result = await requirePool().query(
      'SELECT id, email, display_name, password_hash FROM users WHERE email = $1',
      [email.trim().toLowerCase()]
    );
    const user = result.rows[0];
    if (!user || !(await argon2.verify(user.password_hash, password))) {
      return response.status(401).json({ error: 'INVALID_CREDENTIALS', message: '이메일 또는 비밀번호가 올바르지 않습니다.' });
    }
    await startSession(request, user.id);
    // If a password reset committed while the old password was being verified,
    // the newly saved session may have missed the reset's session deletion.
    const current = await requirePool().query('SELECT 1 FROM users WHERE id = $1 AND password_hash = $2',
      [user.id, user.password_hash]);
    if (!current.rowCount) {
      return request.session.destroy(() => response.status(401).json({
        error: 'INVALID_CREDENTIALS', message: '이메일 또는 비밀번호가 올바르지 않습니다.'
      }));
    }
    response.json({ user: { id: user.id, email: user.email, displayName: user.display_name } });
  } catch (error) {
    handleDatabaseError(error, response);
  }
});

function resetLimiter(limit) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'TOO_MANY_ATTEMPTS', message: '요청이 많습니다. 잠시 후 다시 시도해 주세요.' }
  });
}

router.post('/password-reset/request', resetLimiter(5), async (request, response) => {
  response.set('Cache-Control', 'no-store');
  const { email } = request.body || {};
  if (!validString(email, 254) || !emailPattern.test(email.trim())) {
    return response.status(400).json({ error: 'INVALID_EMAIL', message: '가입 이메일 형식을 확인해 주세요.' });
  }
  const delivery = resetDeliveryConfig();
  if (!delivery) {
    return response.status(503).json({
      error: 'RESET_DELIVERY_UNAVAILABLE', message: '비밀번호 재설정 메일 발송이 아직 설정되지 않았습니다.'
    });
  }
  try {
    await queueReset(email.trim().toLowerCase(), delivery.mode);
    response.status(202).json({ delivery: delivery.mode });
  } catch (error) {
    handleDatabaseError(error, response);
  }
});

router.post('/password-reset/confirm', resetLimiter(10), async (request, response) => {
  response.set('Cache-Control', 'no-store');
  const { token, password } = request.body || {};
  if (!validPassword(password)) {
    return response.status(400).json({ error: 'INVALID_PASSWORD', message: '비밀번호는 12자 이상 128자 이하여야 합니다.' });
  }
  try {
    if (!(await resetPassword(token, password))) {
      return response.status(400).json({
        error: 'INVALID_RESET_TOKEN', message: '링크가 만료되었거나 사용할 수 없습니다. 재설정을 다시 요청해 주세요.'
      });
    }
    request.session = null;
    clearSessionCookie(response);
    response.status(204).end();
  } catch (error) {
    handleDatabaseError(error, response);
  }
});

router.post('/logout', async (request, response) => {
  if (!request.session) return response.status(503).json({ error: 'SESSION_UNAVAILABLE', message: '세션 저장소 설정이 필요합니다.' });
  request.session.destroy((error) => {
    if (error) return handleDatabaseError(error, response);
    clearSessionCookie(response);
    response.status(204).end();
  });
});

router.get('/me', requireAuth, async (request, response) => {
  try {
    const result = await requirePool().query(
      'SELECT id, email, display_name FROM users WHERE id = $1',
      [request.session.userId]
    );
    if (!result.rowCount) {
      return request.session.destroy(() => response.status(401).json({ error: 'AUTHENTICATION_REQUIRED', message: '로그인이 필요합니다.' }));
    }
    const user = result.rows[0];
    response.json({ user: { id: user.id, email: user.email, displayName: user.display_name } });
  } catch (error) {
    handleDatabaseError(error, response);
  }
});

module.exports = router;
