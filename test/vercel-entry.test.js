const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const request = require('supertest');
const app = require('../server');

test('Vercel entry exports the Express handler and does not start a listener', () => {
  assert.equal(typeof app, 'function');
  assert.equal(typeof app.listen, 'function');
  const projectRoot = path.join(__dirname, '..');
  execFileSync(process.execPath, ['server.js'], {
    cwd: projectRoot,
    env: { ...process.env, VERCEL: '1', DATABASE_URL: '', SESSION_SECRET: '' },
    stdio: 'pipe',
  });
});

test('Express handles API health and API misses without returning a 500 or the SPA', async () => {
  const health = await request(app).get('/api/health');
  assert.ok([200, 503].includes(health.status));
  assert.equal(typeof health.body.database.connected, 'boolean');

  const missing = await request(app).get('/api/__vercel-test-not-found');
  assert.equal(missing.status, 404);
  assert.equal(missing.body.error, 'API_NOT_FOUND');
});

test('Vercel static SPA output and rewrites cover refreshable React routes', async () => {
  const projectRoot = path.join(__dirname, '..');
  const vercelConfig = JSON.parse(fs.readFileSync(path.join(projectRoot, 'vercel.json'), 'utf8'));
  const publicDirectory = path.join(projectRoot, 'public');
  assert.equal(fs.existsSync(path.join(publicDirectory, 'app.html')), true, 'Run npm run build first.');
  assert.equal(fs.existsSync(path.join(publicDirectory, 'legacy-index.html')), true);
  assert.equal(fs.existsSync(path.join(publicDirectory, 'legacy-login.html')), true);
  assert.match(fs.readFileSync(path.join(publicDirectory, 'legacy-index.html'), 'utf8'), /\/js\/letter-mock\.js/);
  assert.equal(fs.existsSync(path.join(publicDirectory, 'index.html')), false);
  assert.equal(fs.existsSync(path.join(publicDirectory, 'login.html')), false);
  const clientBundle = fs.readdirSync(path.join(publicDirectory, 'app-assets'))
    .find((file) => file.endsWith('.js'));
  assert.ok(clientBundle);
  const staticAsset = await request(app).get(`/app-assets/${clientBundle}`);
  assert.equal(staticAsset.status, 200);
  assert.match(staticAsset.headers['content-type'], /javascript/);
  for (const route of ['/', '/login', '/forgot-password', '/reset-password', '/app', '/app/home']) {
    const page = await request(app).get(route);
    assert.equal(page.status, 200, `${route} should resolve to the SPA`);
    assert.match(page.text, /app-assets\/index-.*\.js/);
  }
  for (const route of ['/legacy', '/index.html', '/login.html']) {
    const page = await request(app).get(route);
    assert.equal(page.status, 200, `${route} should resolve to the preserved legacy page`);
  }
  assert.equal(vercelConfig.framework, 'express');
  assert.equal(Object.hasOwn(vercelConfig, 'builds'), false);
  assert.equal(Object.hasOwn(vercelConfig, 'routes'), false);
  for (const route of ['/', '/login', '/forgot-password', '/reset-password', '/app', '/app/:path*']) {
    assert.ok(vercelConfig.rewrites.some(({ source, destination }) => source === route && destination === '/app.html'));
  }
  assert.equal(vercelConfig.rewrites.some(({ source }) => source.startsWith('/api')), false);
});
