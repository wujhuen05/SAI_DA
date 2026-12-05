const { createHash, randomBytes } = require('node:crypto');

const authorizationEndpoint = 'https://kauth.kakao.com/oauth/authorize';
const tokenEndpoint = 'https://kauth.kakao.com/oauth/token';
const userInfoEndpoint = 'https://kapi.kakao.com/v2/user/me';
const KAKAO_DEFAULT_DISPLAY_NAME = '카카오 사용자';

function kakaoConfig() {
  const restApiKey = process.env.KAKAO_REST_API_KEY?.trim() || '';
  const clientSecret = process.env.KAKAO_CLIENT_SECRET?.trim() || '';
  const redirectUri = process.env.KAKAO_REDIRECT_URI?.trim() || '';
  if (!restApiKey || !clientSecret || !redirectUri) return null;

  let redirectUrl;
  try {
    redirectUrl = new URL(redirectUri);
  } catch {
    return null;
  }
  const loopbackHost = ['localhost', '127.0.0.1', '[::1]'].includes(redirectUrl.hostname);
  const localHttp = redirectUrl.protocol === 'http:' && loopbackHost;
  const hosted = Boolean(process.env.VERCEL) || process.env.NODE_ENV === 'production';
  if (hosted && loopbackHost) return null;
  if (redirectUrl.protocol !== 'https:' && !(localHttp && !hosted)) return null;
  return { restApiKey, clientSecret, redirectUri };
}

function createAuthorizationRequest({ restApiKey, redirectUri, state, verifier, scope }) {
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const authorizationUrl = new URL(authorizationEndpoint);
  authorizationUrl.search = new URLSearchParams({
    response_type: 'code',
    client_id: restApiKey,
    redirect_uri: redirectUri,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256'
  });
  if (scope) authorizationUrl.searchParams.set('scope', scope);
  return authorizationUrl.toString();
}

async function responseJson(response) {
  let body;
  try {
    body = await response.json();
  } catch {
    throw new Error('KAKAO_RESPONSE_INVALID');
  }
  if (!response.ok) {
    const error = new Error('KAKAO_REQUEST_FAILED');
    if (body?.error === 'invalid_grant') error.code = 'KAKAO_REFRESH_TOKEN_INVALID';
    throw error;
  }
  return body;
}

async function exchangeAuthorizationTokens({ code, verifier, config }) {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: config.restApiKey,
    client_secret: config.clientSecret,
    redirect_uri: config.redirectUri,
    code,
    code_verifier: verifier
  });
  const response = await fetch(tokenEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8' },
    body,
    signal: AbortSignal.timeout(10000)
  });
  const token = await responseJson(response);
  if (typeof token.access_token !== 'string' || !token.access_token) {
    throw new Error('KAKAO_RESPONSE_INVALID');
  }
  return token;
}

async function exchangeAuthorizationCode(options) {
  const token = await exchangeAuthorizationTokens(options);
  return token.access_token;
}

async function refreshKakaoTokens(refreshToken, config) {
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: config.restApiKey,
    client_secret: config.clientSecret,
    refresh_token: refreshToken
  });
  const response = await fetch(tokenEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8' },
    body,
    signal: AbortSignal.timeout(10000)
  });
  const token = await responseJson(response);
  if (typeof token.access_token !== 'string' || !token.access_token) {
    throw new Error('KAKAO_RESPONSE_INVALID');
  }
  return token;
}

async function getKakaoScopes(accessToken) {
  const response = await fetch('https://kapi.kakao.com/v2/user/scopes', {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(10000)
  });
  const body = await responseJson(response);
  return Array.isArray(body.scopes) ? body.scopes : [];
}

async function revokeKakaoScopes(accessToken, scopes) {
  const response = await fetch('https://kapi.kakao.com/v2/user/revoke/scopes', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8'
    },
    body: new URLSearchParams({ scopes: JSON.stringify(scopes) }),
    signal: AbortSignal.timeout(10000)
  });
  return responseJson(response);
}

async function getKakaoUser(accessToken) {
  const response = await fetch(userInfoEndpoint, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(10000)
  });
  const rawBody = await response.text();
  if (!response.ok) throw new Error('KAKAO_REQUEST_FAILED');

  let body;
  try {
    body = JSON.parse(rawBody);
  } catch {
    throw new Error('KAKAO_RESPONSE_INVALID');
  }
  const exactId = rawBody.match(/^\s*\{\s*"id"\s*:\s*(\d+)/)?.[1];
  const providerUserId = exactId || (typeof body.id === 'string' ? body.id : '');
  if (!/^\d+$/.test(providerUserId)) throw new Error('KAKAO_RESPONSE_INVALID');

  const account = body.kakao_account;
  const profileNickname = account?.profile?.nickname;
  const nickname = typeof profileNickname === 'string'
    && (account?.profile_nickname_needs_agreement ?? account?.profile_needs_agreement) !== true
    && !/[\x00-\x1f\x7f]/.test(profileNickname.trim())
    ? Array.from(profileNickname.trim()).slice(0, 80).join('') || null
    : null;
  const email = account?.is_email_valid && account?.is_email_verified
    && typeof account.email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(account.email)
    ? account.email.trim().toLowerCase()
    : null;
  return {
    providerUserId,
    nickname,
    email
  };
}

function newOAuthCredentials() {
  return {
    state: randomBytes(32).toString('base64url'),
    verifier: randomBytes(32).toString('base64url')
  };
}

module.exports = {
  KAKAO_DEFAULT_DISPLAY_NAME,
  kakaoConfig,
  createAuthorizationRequest,
  exchangeAuthorizationTokens,
  exchangeAuthorizationCode,
  refreshKakaoTokens,
  getKakaoScopes,
  revokeKakaoScopes,
  getKakaoUser,
  newOAuthCredentials
};
