const assert = require('node:assert/strict');
const test = require('node:test');
const { kakaoConfig } = require('../src/auth/kakao');

test('Kakao OAuth rejects a localhost callback in hosted environments', () => {
  const names = ['VERCEL', 'NODE_ENV', 'KAKAO_REST_API_KEY', 'KAKAO_CLIENT_SECRET', 'KAKAO_REDIRECT_URI'];
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  try {
    process.env.KAKAO_REST_API_KEY = 'test-rest-key';
    process.env.KAKAO_CLIENT_SECRET = 'test-client-secret';
    process.env.KAKAO_REDIRECT_URI = 'http://localhost:3000/api/auth/kakao/callback';
    delete process.env.VERCEL;
    process.env.NODE_ENV = 'development';
    assert.equal(kakaoConfig()?.redirectUri, process.env.KAKAO_REDIRECT_URI);

    process.env.VERCEL = '1';
    assert.equal(kakaoConfig(), null);
    for (const host of ['localhost', '127.0.0.1', '[::1]']) {
      process.env.KAKAO_REDIRECT_URI = `https://${host}/api/auth/kakao/callback`;
      assert.equal(kakaoConfig(), null);
    }

    process.env.KAKAO_REDIRECT_URI = 'https://sai-da.vercel.app/api/auth/kakao/callback';
    assert.equal(kakaoConfig()?.redirectUri, process.env.KAKAO_REDIRECT_URI);
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});
