const express = require('express');
const session = require('express-session');
const connectPgSimple = require('connect-pg-simple');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('node:path');
const fs = require('node:fs');
const { getSetupStatus, sessionSecret } = require('./config');
const { pool } = require('./db/pool');
const { storageConfig } = require('./storage');
const authRoutes = require('./routes/auth');
const kakaoNotificationRoutes = require('./routes/kakao-notifications');
const reminderRoutes = require('./routes/reminders').router;
const projectRoutes = require('./routes/projects');
const dashboardRoutes = require('./routes/dashboard');
const roadmapRoutes = require('./routes/roadmap');
const workRoutes = require('./routes/work');
const assistantRoutes = require('./routes/assistant');
const letterRoutes = require('./routes/letters');
const { handleDatabaseError } = require('./middleware/auth');

const app = express();
const publicDirectory = path.join(__dirname, '../public');
const clientBuildDirectory = path.join(__dirname, '../dist');

app.disable('x-powered-by');
if (process.env.VERCEL || process.env.NODE_ENV === 'production') app.set('trust proxy', 1);

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      fontSrc: ["'self'"],
      imgSrc: ["'self'", 'data:'],
      connectSrc: ["'self'", process.env.SUPABASE_URL, 'https://*.supabase.co'].filter(Boolean),
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      frameAncestors: ["'none'"]
    }
  }
}));
// A 2 MiB UTF-8 text file can expand when JSON escapes control characters.
app.use(express.json({ limit: '13mb' }));

const { sessionConfigured } = getSetupStatus();
if (pool && sessionConfigured) {
  const PgSession = connectPgSimple(session);
  app.use(session({
    name: 'saida.sid',
    secret: sessionSecret,
    store: new PgSession({ pool, tableName: 'sessions', createTableIfMissing: false, pruneSessionInterval: 15 * 60 }),
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL),
      sameSite: 'lax',
      path: '/',
      maxAge: 7 * 24 * 60 * 60 * 1000
    }
  }));
} else {
  app.use((_request, _response, next) => next());
}

app.use('/api', (request, response, next) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)) return next();
  const origin = request.get('origin');
  const fetchSite = request.get('sec-fetch-site');
  if (fetchSite === 'cross-site') {
    return response.status(403).json({ error: 'CROSS_SITE_REQUEST_BLOCKED', message: '요청 출처를 확인할 수 없습니다.' });
  }
  if (origin) {
    const expectedOrigin = process.env.APP_ORIGIN || `${request.protocol}://${request.get('host')}`;
    try {
      if (new URL(origin).origin !== new URL(expectedOrigin).origin) {
        return response.status(403).json({ error: 'CROSS_SITE_REQUEST_BLOCKED', message: '요청 출처를 확인할 수 없습니다.' });
      }
    } catch {
      return response.status(403).json({ error: 'CROSS_SITE_REQUEST_BLOCKED', message: '요청 출처를 확인할 수 없습니다.' });
    }
  }
  next();
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'TOO_MANY_ATTEMPTS', message: '요청이 많습니다. 잠시 후 다시 시도해 주세요.' }
});

app.get('/api/health', async (_request, response) => {
  const setup = getSetupStatus();
  let databaseConnected = false;
  let databaseMigrated = false;
  let kakaoNotificationSchemaReady = false;
  let reminderSchemaReady = false;
  if (pool) {
    try {
      await pool.query('SELECT 1');
      databaseConnected = true;
      const schema = await pool.query(`
        SELECT to_regclass('public.schema_migrations') IS NOT NULL
          AND to_regclass('public.users') IS NOT NULL
          AND to_regclass('public.sessions') IS NOT NULL
          AND to_regclass('public.projects') IS NOT NULL
          AND to_regclass('public.project_members') IS NOT NULL
          AND to_regclass('public.tasks') IS NOT NULL
          AND to_regclass('public.collaboration_records') IS NOT NULL
          AND to_regclass('public.task_submissions') IS NOT NULL
          AND to_regclass('public.storage_upload_intents') IS NOT NULL
          AND to_regclass('public.task_submission_links') IS NOT NULL
          AND to_regclass('public.project_message_fingerprints') IS NOT NULL
          AND to_regclass('public.record_analysis_drafts') IS NOT NULL
          AND to_regclass('public.record_analysis_items') IS NOT NULL
          AND to_regclass('public.record_analysis_task_reviews') IS NOT NULL
          AND to_regclass('public.record_analysis_source_messages') IS NOT NULL
          AND to_regclass('public.record_analysis_drafts_openai_source_idx') IS NOT NULL
          AND to_regclass('public.assistant_conversations') IS NOT NULL
          AND to_regclass('public.assistant_messages') IS NOT NULL
          AND to_regclass('public.private_letters') IS NOT NULL
          AND to_regclass('public.project_notifications') IS NOT NULL AS migrated
      `);
      databaseMigrated = schema.rows[0].migrated;
      if (databaseMigrated) {
        const kakaoSchema = await pool.query(`
          SELECT to_regclass('public.kakao_notification_preferences') IS NOT NULL
            AND to_regclass('public.kakao_message_credentials') IS NOT NULL
            AND to_regclass('public.kakao_notification_outbox') IS NOT NULL AS ready
        `);
        kakaoNotificationSchemaReady = kakaoSchema.rows[0].ready;
        const reminderSchema = await pool.query(`
          SELECT to_regclass('public.user_reminder_preferences') IS NOT NULL
            AND EXISTS(SELECT 1 FROM information_schema.columns
              WHERE table_schema='public' AND table_name='project_notifications'
                AND column_name='related_milestone_id') AS ready
        `);
        reminderSchemaReady = reminderSchema.rows[0].ready;
      }
    } catch {
      databaseConnected = false;
    }
  }
  const ready = setup.databaseConfigured && setup.sessionConfigured && databaseConnected && databaseMigrated;
  response.status(ready ? 200 : 503).json({
    status: ready ? 'ok' : 'setup_required',
    database: { configured: setup.databaseConfigured, connected: databaseConnected, migrated: databaseMigrated },
    session: { configured: setup.sessionConfigured },
    features: { authentication: ready, projects: ready, work: ready && databaseMigrated, collaborationRecords: ready && databaseMigrated, mockAnalysis: ready && databaseMigrated, projectAssistant: ready && databaseMigrated, privateLetters: ready && databaseMigrated, projectDashboard: ready && databaseMigrated, notifications: ready && databaseMigrated, kakaoNotifications: ready && kakaoNotificationSchemaReady, reminders: ready && reminderSchemaReady, ai: false, fileStorage: Boolean(storageConfig()) }
  });
});

app.use('/api/auth', authLimiter, authRoutes);
app.use('/api/kakao-notifications', kakaoNotificationRoutes);
app.use('/api/reminders', reminderRoutes);
app.use('/api/projects', dashboardRoutes);
app.use('/api/projects', roadmapRoutes);
app.use('/api/projects', projectRoutes);
app.use('/api/work', workRoutes);
app.use('/api/assistant', assistantRoutes);
app.use('/api/letters', letterRoutes);
app.use('/api', (_request, response) => {
  response.status(404).json({ error: 'API_NOT_FOUND', message: 'API 경로를 찾을 수 없습니다.' });
});

app.get('/favicon.ico', (_request, response) => response.status(204).end());
const clientEntry = path.join(clientBuildDirectory, 'index.html');
const sendLegacyApp = (request, response) => {
  const page = request.session?.userId ? 'legacy-index.html' : 'legacy-login.html';
  response.sendFile(path.join(publicDirectory, page));
};
const sendClientApp = (request, response, next) => {
  const entry = fs.existsSync(clientEntry) ? clientEntry : path.join(publicDirectory, 'app.html');
  if (!fs.existsSync(entry)) return next();
  response.set('Cache-Control', 'no-store, max-age=0, must-revalidate');
  return response.sendFile(entry, { cacheControl: false });
};

app.get(['/legacy', '/index.html'], sendLegacyApp);
app.get(['/', '/app.html', '/login', '/forgot-password', '/reset-password', '/app', '/app/*'], sendClientApp);
const appAssetOptions = { index: false, maxAge: '1y', immutable: true };
app.use('/app-assets', express.static(path.join(clientBuildDirectory, 'app-assets'), appAssetOptions));
app.use('/app-assets', express.static(path.join(publicDirectory, 'app-assets'), appAssetOptions));
app.use('/app-assets', (_request, response) => {
  response.set('Cache-Control', 'no-store').status(404).type('text/plain').send('Not Found');
});
app.use(express.static(clientBuildDirectory, { index: false }));
app.use(express.static(publicDirectory, { extensions: ['html'] }));
app.get(/.*/, sendLegacyApp);

app.use((error, _request, response, _next) => {
  if (error.type === 'entity.parse.failed') {
    return response.status(400).json({ error: 'INVALID_JSON', message: '요청 JSON 형식이 올바르지 않습니다.' });
  }
  handleDatabaseError(error, response);
});

module.exports = app;
