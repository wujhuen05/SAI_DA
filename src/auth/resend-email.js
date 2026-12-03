const { randomUUID } = require('node:crypto');

const emailPattern = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

function resendEmailConfig(env = process.env) {
  if (env.RESEND_ENABLED !== 'true') return null;
  const apiKey = typeof env.RESEND_API_KEY === 'string' ? env.RESEND_API_KEY.trim() : '';
  const from = typeof env.RESEND_FROM_EMAIL === 'string' ? env.RESEND_FROM_EMAIL.trim() : '';
  const appOrigin = typeof env.APP_ORIGIN === 'string' ? env.APP_ORIGIN.trim() : '';
  const testMode = env.RESEND_TEST_MODE === 'true';
  const testEmail = typeof env.RESEND_TEST_EMAIL === 'string' ? env.RESEND_TEST_EMAIL.trim().toLowerCase() : '';
  if (!apiKey || /\s/.test(apiKey) || !from || /[\r\n]/.test(from)) return null;

  let origin;
  try {
    const parsed = new URL(appOrigin);
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
    const localTestOrigin = testMode && !env.VERCEL && env.NODE_ENV !== 'production' && loopback && parsed.protocol === 'http:';
    if ((parsed.protocol !== 'https:' && !localTestOrigin) || parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) return null;
    origin = parsed.origin;
  } catch {
    return null;
  }

  const address = /<([^<>]+)>$/.exec(from)?.[1] || from;
  if (!emailPattern.test(address)) return null;
  const domain = address.slice(address.lastIndexOf('@') + 1).toLowerCase();
  if (testMode) {
    if (address.toLowerCase() !== 'onboarding@resend.dev' || !emailPattern.test(testEmail)) return null;
  } else if (domain === 'resend.dev' || domain.endsWith('.resend.dev')) {
    return null;
  }

  return { apiKey, from, origin, testMode, testEmail: testMode ? testEmail : null };
}

function createResetEmail(origin, token) {
  const url = new URL('/reset-password', origin);
  url.hash = new URLSearchParams({ token }).toString();
  const resetUrl = url.href;
  const safeUrl = resetUrl.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return {
    url: resetUrl,
    subject: '사이:다 비밀번호 재설정',
    text: `사이:다 비밀번호 재설정\n\n아래 버튼 또는 링크에서 30분 안에 새 비밀번호를 설정해 주세요.\n${resetUrl}\n\n본인이 요청하지 않았다면 이 메일을 무시해 주세요.`,
    html: `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#f7f4e8;color:#24352c;font-family:Arial,'Apple SD Gothic Neo',sans-serif"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:32px 12px;background:#f7f4e8"><tr><td align="center"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#fffdf6;border:1px solid #d7dfd4;border-radius:18px"><tr><td style="padding:32px 28px"><p style="margin:0 0 24px;color:#315944;font-size:14px;font-weight:700;letter-spacing:.08em">SAI:DA · RETRO WORKSPACE</p><h1 style="margin:0 0 14px;font-size:24px;line-height:1.35">비밀번호를 재설정해 주세요</h1><p style="margin:0 0 22px;color:#53645a;font-size:16px;line-height:1.7">사이:다 계정의 비밀번호 재설정 요청을 받았습니다. 아래 버튼을 눌러 새 비밀번호를 설정해 주세요.</p><p style="margin:0 0 22px"><a href="${safeUrl}" style="display:inline-block;padding:14px 22px;background:#315944;color:#fff;text-decoration:none;font-weight:700;border-radius:10px">새 비밀번호 설정</a></p><p style="margin:0 0 18px;color:#53645a;font-size:14px;line-height:1.6">이 링크는 30분 동안 한 번 사용할 수 있습니다.</p><p style="margin:0;color:#718078;font-size:13px;line-height:1.6">본인이 요청하지 않았다면 이 메일을 무시해 주세요. 비밀번호는 변경되지 않습니다.</p></td></tr></table></td></tr></table></body></html>`
  };
}

async function sendResendResetEmail({ config, to, token, idempotencyKey = `password-reset-${randomUUID()}`, fetchImpl = globalThis.fetch }) {
  if (!config || typeof fetchImpl !== 'function') throw new Error('RESEND_DELIVERY_UNAVAILABLE');
  const recipient = typeof to === 'string' ? to.trim().toLowerCase() : '';
  const sender = /<([^<>]+)>$/.exec(config.from)?.[1] || config.from;
  if (config.testMode && recipient !== config.testEmail) throw new Error('RESEND_TEST_RECIPIENT_BLOCKED');
  if (!config.testMode && /@(?:[^@.]+\.)*resend\.dev$/i.test(sender)) throw new Error('RESEND_TEST_MODE_REQUIRED');
  const message = createResetEmail(config.origin, token);
  try {
    const response = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': idempotencyKey
      },
      body: JSON.stringify({ from: config.from, to: [recipient], subject: message.subject, text: message.text, html: message.html }),
      signal: AbortSignal.timeout(10_000)
    });
    if (!response.ok) throw new Error('RESEND_DELIVERY_FAILED');
  } catch {
    // Do not include API response bodies, recipient addresses, reset URLs, or credentials in errors.
    throw new Error('RESEND_DELIVERY_FAILED');
  }
}

module.exports = { resendEmailConfig, createResetEmail, sendResendResetEmail };
