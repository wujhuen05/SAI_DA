require('dotenv').config({
  path: process.env.DOTENV_CONFIG_PATH || '.env',
  override: Boolean(process.env.DOTENV_CONFIG_PATH),
  quiet: true,
});

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const test = require('node:test');
const { pool } = require('../src/db/pool');
const {
  deadlineReminderTypes,
  taskDeadlineReminderTypes,
  localDateKey,
  validTimeZone,
} = require('../src/reminders/policy');
const { eventDetails, reminderSweep } = require('../src/reminders/sweep');
const { hasValidCronAuthorization } = require('../src/routes/reminders');
const { notify } = require('../src/roadmap/service');
const { isLocalTestDatabase } = require('../src/reminders/database-safety');

test('Cron sweep authentication requires a long secret and an exact bearer token', () => {
  assert.equal(hasValidCronAuthorization('Bearer abcdefghijklmnop', 'abcdefghijklmnop'), true);
  assert.equal(hasValidCronAuthorization('Bearer wrong-secret-value', 'abcdefghijklmnop'), false);
  assert.equal(hasValidCronAuthorization('abcdefghijklmnop', 'abcdefghijklmnop'), false);
  assert.equal(hasValidCronAuthorization('Bearer short', 'short'), false);
  assert.equal(hasValidCronAuthorization(undefined, 'abcdefghijklmnop'), false);
});

test('reminder DB writes are restricted to a local PostgreSQL test database', () => {
  assert.equal(isLocalTestDatabase('postgresql://user:pass@localhost:5432/saida_reminder_test'), true);
  assert.equal(isLocalTestDatabase('postgresql://user:pass@127.0.0.1/saida_resend_test'), true);
  assert.equal(isLocalTestDatabase('postgresql://user:pass@db.neon.tech/saida_reminder_test'), false);
  assert.equal(isLocalTestDatabase('postgresql://user:pass@localhost:5432/saida'), false);
  assert.equal(isLocalTestDatabase('not-a-database-url'), false);
});

test('reminder sweep stays inactive until migration 018 schema exists', async () => {
  let connected = false;
  const result = await reminderSweep({
    async query() { return { rows: [{ ready: false }] }; },
    async connect() { connected = true; throw new Error('Must not open a transaction.'); },
  });
  assert.deepEqual(result, { available: false, created: 0, byType: {} });
  assert.equal(connected, false);
});

test('roadmap notifications remain writable on migration 017 and link milestones after 018', async () => {
  const milestone = {
    id: '77777777-7777-4777-8777-777777777777',
    project_id: '11111111-1111-4111-8111-111111111111',
    title: '로드맵 일정',
    revision: 3,
  };
  for (const schemaReady of [false, true]) {
    const calls = [];
    await notify({
      async query(sql, values) {
        calls.push({ sql, values });
        if (sql.includes('information_schema.columns')) return { rows: [{ ready: schemaReady }] };
        return { rows: [] };
      },
    }, milestone, 'milestone_schedule_changed', '일정이 변경됐어요');
    const insert = calls[1];
    assert.equal(insert.values.length, schemaReady ? 6 : 5);
    assert.equal(insert.sql.includes('related_milestone_id'), schemaReady);
    if (schemaReady) assert.equal(insert.values[5], milestone.id);
  }
});

test('deadline reminders use the recipient timezone and separate due today from 24 hours', () => {
  const now = new Date('2026-12-02T00:30:00.000Z');
  const due = new Date('2026-12-02T08:00:00.000Z');
  assert.equal(localDateKey(now, 'Asia/Seoul'), '2026-12-02');
  assert.equal(localDateKey(now, 'America/Los_Angeles'), '2026-12-01');
  assert.deepEqual(deadlineReminderTypes({ dueAt: due, now, timeZone: 'Asia/Seoul' }), ['deadline_today']);
  assert.deepEqual(deadlineReminderTypes({ dueAt: due, now, timeZone: 'America/Los_Angeles' }), ['deadline_soon']);
  assert.equal(validTimeZone('Asia/Seoul'), true);
  assert.equal(validTimeZone('Not/A-Timezone'), false);
});

test('completed or submitted tasks do not get deadline reminders, but completion is a separate event', () => {
  const now = new Date('2026-12-02T00:30:00.000Z');
  const past = new Date('2026-12-01T22:00:00.000Z');
  assert.deepEqual(deadlineReminderTypes({ dueAt: past, now, timeZone: 'Asia/Seoul' }), ['overdue']);
  assert.deepEqual(deadlineReminderTypes({ dueAt: past, now, timeZone: 'Asia/Seoul', completed: true }), []);
  assert.deepEqual(deadlineReminderTypes({ dueAt: past, now, timeZone: 'Asia/Seoul', submitted: true }), []);
  assert.deepEqual(deadlineReminderTypes({ dueAt: past, now, timeZone: 'Asia/Seoul', completed: true, submitted: false }), []);
});

test('task reminders cover 24 hours, 3 hours, and 30 minutes with a scheduler catch-up window', () => {
  const now = new Date('2026-12-02T00:30:00.000Z');
  const dueIn = (milliseconds) => new Date(+now + milliseconds);
  assert.deepEqual(taskDeadlineReminderTypes({ dueAt: dueIn(24 * 60 * 60 * 1000), now }), ['deadline_24h']);
  assert.deepEqual(taskDeadlineReminderTypes({ dueAt: dueIn(23.5 * 60 * 60 * 1000), now }), ['deadline_24h']);
  assert.deepEqual(taskDeadlineReminderTypes({ dueAt: dueIn(23 * 60 * 60 * 1000), now }), []);
  assert.deepEqual(taskDeadlineReminderTypes({ dueAt: dueIn(3 * 60 * 60 * 1000), now }), ['deadline_3h']);
  assert.deepEqual(taskDeadlineReminderTypes({ dueAt: dueIn(2.5 * 60 * 60 * 1000), now }), ['deadline_3h']);
  assert.deepEqual(taskDeadlineReminderTypes({ dueAt: dueIn(2 * 60 * 60 * 1000), now }), []);
  assert.deepEqual(taskDeadlineReminderTypes({ dueAt: dueIn(30 * 60 * 1000), now }), ['deadline_30m']);
  assert.deepEqual(taskDeadlineReminderTypes({ dueAt: dueIn(1), now }), ['deadline_30m']);
  assert.deepEqual(taskDeadlineReminderTypes({ dueAt: dueIn(-1), now }), ['overdue']);
  assert.deepEqual(taskDeadlineReminderTypes({ dueAt: dueIn(24 * 60 * 60 * 1000), now, completed: true }), []);
  assert.deepEqual(taskDeadlineReminderTypes({ dueAt: dueIn(24 * 60 * 60 * 1000), now, submitted: true }), []);
});

test('task reminder stages share the migration 018 event type and have distinct idempotency keys', () => {
  const row = {
    id: '22222222-2222-4222-8222-222222222222',
    due_epoch_rounded: '1796257800',
    due_at: new Date('2026-12-03T00:30:00.000Z'),
  };
  const stages = ['deadline_24h', 'deadline_3h', 'deadline_30m']
    .map((stage) => eventDetails(stage, row, 'task'));
  assert.deepEqual(stages.map(({ type }) => type), ['deadline_soon', 'deadline_soon', 'deadline_soon']);
  assert.deepEqual(stages.map(({ key }) => key), [
    'deadline-soon:22222222-2222-4222-8222-222222222222:1796257800',
    'deadline-3h:22222222-2222-4222-8222-222222222222:1796257800',
    'deadline-30m:22222222-2222-4222-8222-222222222222:1796257800',
  ]);
  assert.deepEqual(stages.map(({ title }) => title), [
    '업무 마감 24시간 전이에요',
    '업무 마감 3시간 전이에요',
    '업무 마감 30분 전이에요',
  ]);
});

test('reminder sweep commits one idempotent project-scoped insert batch without external providers', async () => {
  const projectId = '11111111-1111-4111-8111-111111111111';
  const now = new Date('2026-12-02T00:30:00.000Z');
  const taskRows = [
    { id: '22222222-2222-4222-8222-222222222222', project_id: projectId, title: '24시간 업무', due_at: new Date('2026-12-03T00:30:00Z'), due_epoch_rounded: '1796257800', recipient_user_id: '55555555-5555-4555-8555-555555555555', time_zone: 'America/Los_Angeles' },
    { id: '44444444-4444-4444-8444-444444444444', project_id: projectId, title: '3시간 업무', due_at: new Date('2026-12-02T03:30:00Z'), due_epoch_rounded: '1796182200', recipient_user_id: '33333333-3333-4333-8333-333333333333', time_zone: 'Asia/Seoul' },
    { id: '66666666-6666-4666-8666-666666666666', project_id: projectId, title: '30분 업무', due_at: new Date('2026-12-02T01:00:00Z'), due_epoch_rounded: '1796173200', recipient_user_id: '33333333-3333-4333-8333-333333333333', time_zone: 'Asia/Seoul' },
    { id: '88888888-8888-4888-8888-888888888888', project_id: projectId, title: '미완료 지연 업무', due_at: new Date('2026-12-01T22:00:00Z'), due_epoch_rounded: '1796162400', recipient_user_id: '55555555-5555-4555-8555-555555555555', time_zone: 'America/Los_Angeles' },
  ];
  const milestoneRows = [
    { id: '77777777-7777-4777-8777-777777777777', project_id: projectId, title: '로드맵 일정', due_at: new Date('2026-12-02T08:00:00Z'), due_epoch_text: '1796198400.000000', recipient_user_id: '33333333-3333-4333-8333-333333333333', time_zone: 'Asia/Seoul', legacy_soon_exists: false },
  ];
  const statements = [];
  let inserts = 0;
  const client = {
    async query(sql, params = []) {
      statements.push({ sql, params });
      if (sql.includes('FROM tasks t')) return { rows: taskRows };
      if (sql.includes('FROM project_milestones m')) return { rows: milestoneRows };
      if (sql.includes('WITH proposed AS')) {
        inserts += 1;
        assert.match(sql, /ON CONFLICT\(project_id,recipient_user_id,event_key\) DO NOTHING/);
        if (inserts > 1) return { rows: [] };
        return { rows: [...new Set(params[2])].map((event_type) => ({
          event_type,
          count: params[2].filter((value) => value === event_type).length,
        })) };
      }
      return { rows: [] };
    },
    release() {},
  };
  const fakePool = {
    async query(sql) {
      if (sql.includes('information_schema.columns')) return { rows: [{ ready: true }] };
      return { rows: [] };
    },
    async connect() { return client; },
  };

  const first = await reminderSweep(fakePool, { now, projectId });
  const second = await reminderSweep(fakePool, { now, projectId });
  assert.equal(first.created, 5);
  assert.deepEqual(new Set(Object.keys(first.byType)), new Set([
    'deadline_soon', 'overdue', 'milestone_deadline_today',
  ]));
  assert.equal(first.byType.deadline_soon, 3);
  assert.equal(second.created, 0);
  assert.equal(inserts, 2);
  assert.ok(statements.some(({ sql }) => sql.includes('pg_advisory_xact_lock')));
  assert.ok(statements.some(({ sql }) => sql === 'COMMIT'));
  assert.equal(process.env.KAKAO_MESSAGE_ENABLED, 'false');
  assert.notEqual(process.env.OPENAI_ENABLED, 'true');
});

test('Neon reminder integration remains opt-in and requires the dedicated reminder test environment', async (context) => {
  if (process.env.SAIDA_RUN_DB_TESTS !== 'true') return context.skip('Opt in with SAIDA_RUN_DB_TESTS=true and .env.reminder-test.');
  if (process.env.DOTENV_CONFIG_PATH !== '.env.reminder-test') {
    throw new Error('Refusing DB writes: use DOTENV_CONFIG_PATH=.env.reminder-test, never the default .env.');
  }
  if (!isLocalTestDatabase(process.env.DATABASE_URL)) {
    throw new Error('Refusing DB writes: .env.reminder-test must target a local PostgreSQL *_test database.');
  }
  if (!pool) return context.skip('Set DATABASE_URL in .env.reminder-test.');

  const schema = await pool.query(`
    SELECT to_regclass('public.user_reminder_preferences') AS preferences,
      to_regclass('public.project_notifications') AS notifications,
      to_regclass('public.project_milestones') AS milestones
  `);
  assert.ok(schema.rows[0].preferences, 'Apply migrations 001–018 to the dedicated test database.');
  assert.ok(schema.rows[0].notifications);
  assert.ok(schema.rows[0].milestones);

  const suffix = randomUUID();
  const users = {};
  const projectIds = [];
  const taskIds = {};
  let milestoneId;
  const now = new Date('2026-12-02T00:30:00.000Z');
  try {
    for (const role of ['owner', 'seoul', 'la', 'muted', 'outsider']) {
      const inserted = await pool.query(`
        INSERT INTO users(email,display_name,password_hash)
        VALUES($1,$2,'test-hash') RETURNING id
      `, [`reminder-${role}-${suffix}@example.test`, role]);
      users[role] = inserted.rows[0].id;
    }
    const created = await pool.query(`
      INSERT INTO projects(name,invite_code,created_by)
      VALUES($1,$2,$3) RETURNING id
    `, [`Reminder ${suffix}`, `reminder-${suffix}`, users.owner]);
    const projectId = created.rows[0].id;
    projectIds.push(projectId);
    const outsiderProject = await pool.query(`
      INSERT INTO projects(name,invite_code,created_by)
      VALUES($1,$2,$3) RETURNING id
    `, [`Reminder outsider ${suffix}`, `outsider-${suffix}`, users.outsider]);
    projectIds.push(outsiderProject.rows[0].id);
    await pool.query(`
      INSERT INTO project_members(project_id,user_id,role) VALUES
        ($1,$2,'owner'),($1,$3,'member'),($1,$4,'member'),($1,$5,'member'),($6,$7,'owner')
    `, [projectId, users.owner, users.seoul, users.la, users.muted, outsiderProject.rows[0].id, users.outsider]);
    await pool.query(`
      INSERT INTO user_reminder_preferences(user_id,time_zone,reminders_enabled) VALUES
        ($1,'Asia/Seoul',true),($2,'Asia/Seoul',true),($3,'America/Los_Angeles',true),($4,'Asia/Seoul',false)
    `, [users.owner, users.seoul, users.la, users.muted]);

    async function createTask(name, assignee, dueAt, status = 'not_started') {
      const result = await pool.query(`
        INSERT INTO tasks(project_id,title,assignee_id,due_at,status,created_by)
        VALUES($1,$2,$3,$4,$5,$6) RETURNING id
      `, [projectId, name, assignee, dueAt, status, users.owner]);
      taskIds[name] = result.rows[0].id;
      return result.rows[0].id;
    }
    await createTask('24-hour', users.la, '2026-12-03T00:30:00.000Z');
    await createTask('3-hour', users.seoul, '2026-12-02T03:30:00.000Z');
    await createTask('30-minute', users.seoul, '2026-12-02T01:00:00.000Z');
    await createTask('due-today', users.seoul, '2026-12-02T08:00:00.000Z');
    await createTask('muted-24-hour', users.muted, '2026-12-03T00:30:00.000Z');
    await createTask('overdue', users.la, '2026-12-01T22:00:00.000Z', 'in_progress');
    await createTask('completed-overdue', users.la, '2026-12-01T22:00:00.000Z', 'completed');
    const submittedId = await createTask('submitted-overdue', users.la, '2026-12-01T22:00:00.000Z', 'in_progress');
    await pool.query(`
      INSERT INTO task_submission_links(task_id,submitted_by,url,is_late)
      VALUES($1,$2,'https://example.test/submitted',false)
    `, [submittedId, users.la]);

    const milestone = await pool.query(`
      INSERT INTO project_milestones(title,due_at,assignee_id,sort_order,status,completion_mode,created_by,updated_by,project_id)
      VALUES('Timezone milestone','2026-12-02T08:00:00.000Z',$1,1,'planned','manual',$2,$2,$3)
      RETURNING id
    `, [users.la, users.owner, projectId]);
    milestoneId = milestone.rows[0].id;

    const first = await reminderSweep(pool, { now, projectId });
    const second = await reminderSweep(pool, { now, projectId });
    assert.ok(first.created >= 6);
    assert.equal(second.created, 0);
    const rows = await pool.query(`
      SELECT recipient_user_id,event_type,related_task_id,related_milestone_id,event_key
      FROM project_notifications WHERE project_id=$1 AND event_type IN
        ('deadline_soon','deadline_today','overdue','milestone_deadline_soon','milestone_deadline_today')
    `, [projectId]);
    const has = (user, type, relatedId) => rows.rows.some((row) =>
      row.recipient_user_id === user && row.event_type === type
      && (row.related_task_id === relatedId || row.related_milestone_id === relatedId));
    assert.ok(has(users.la, 'deadline_soon', taskIds['24-hour']));
    assert.ok(has(users.seoul, 'deadline_soon', taskIds['3-hour']));
    assert.ok(has(users.seoul, 'deadline_soon', taskIds['30-minute']));
    assert.equal(has(users.seoul, 'deadline_soon', taskIds['due-today']), false);
    assert.equal(has(users.muted, 'deadline_soon', taskIds['muted-24-hour']), false);
    assert.ok(has(users.la, 'overdue', taskIds.overdue));
    assert.equal(has(users.la, 'overdue', taskIds['completed-overdue']), false);
    assert.equal(has(users.la, 'overdue', submittedId), false);
    assert.ok(has(users.owner, 'milestone_deadline_today', milestoneId));
    assert.ok(has(users.la, 'milestone_deadline_soon', milestoneId));
    assert.equal(rows.rows.some((row) => row.recipient_user_id === users.outsider), false);

    await pool.query(`UPDATE tasks SET status='completed',updated_at=now() WHERE id=$1`, [taskIds['24-hour']]);
    const completion = await pool.query(`
      SELECT count(*)::int AS count FROM project_notifications
      WHERE project_id=$1 AND related_task_id=$2 AND event_type='task_completed'
    `, [projectId, taskIds['24-hour']]);
    assert.ok(completion.rows[0].count >= 2, 'Completion alerts go to the assignee and project owner/admin.');
    assert.equal(process.env.KAKAO_MESSAGE_ENABLED, 'false');
    assert.notEqual(process.env.OPENAI_ENABLED, 'true');
  } finally {
    if (projectIds.length) await pool.query('DELETE FROM projects WHERE id=ANY($1::uuid[])', [projectIds]);
    const userIds = Object.values(users);
    if (userIds.length) await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [userIds]);
  }
});
