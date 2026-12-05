const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const test = require('node:test');
const request = require('supertest');
const app = require('../src/app');
const { pool } = require('../src/db/pool');
const { getSetupStatus } = require('../src/config');

test('roadmap scopes schedules and links, separates submission from completion, and preserves tasks', async (context) => {
  if (!pool || !getSetupStatus().sessionConfigured)
    return context.skip('A migrated test database is required.');
  const health = await request(app).get('/api/health');
  if (health.status !== 200) return context.skip('Test database is unavailable.');
  assert.ok(
    (await pool.query("SELECT to_regclass('project_milestones') AS table_name")).rows[0].table_name,
    'Apply migration 014 to the test database.',
  );
  const users = [];
  const projects = [];
  const owner = request.agent(app);
  const member = request.agent(app);
  const outsider = request.agent(app);
  const iso = (minutes) => new Date(Date.now() + minutes * 60_000).toISOString();
  const soon = iso(60);
  const later = iso(120);
  const past = iso(-60);

  async function register(agent) {
    const result = await agent.post('/api/auth/register').send({
      email: `roadmap-${randomUUID()}@example.test`,
      displayName: '로드맵 검증',
      password: 'roadmap-test-password',
    });
    assert.equal(result.status, 201);
    users.push(result.body.user.id);
    return result.body.user.id;
  }
  async function createProject(agent) {
    const result = await agent.post('/api/projects').send({ name: `로드맵 ${randomUUID()}` });
    assert.equal(result.status, 201);
    projects.push(result.body.project.id);
    return result.body.project;
  }
  async function task(agent, projectId, assigneeId) {
    const response = await agent.post(`/api/work/projects/${projectId}/tasks`).send({
      title: '연결할 업무',
      description: '',
      requirements: '',
      dueAt: later,
      assigneeId,
    });
    assert.equal(response.status, 201);
    return response.body.task.id;
  }

  try {
    await register(owner);
    const memberId = await register(member);
    const outsiderId = await register(outsider);
    const { id: projectId, invite_code: code } = await createProject(owner);
    const { id: otherId } = await createProject(outsider);
    const base = `/api/projects/${projectId}/roadmap`;
    const otherBase = `/api/projects/${otherId}/roadmap`;
    assert.equal((await member.post('/api/projects/join').send({ inviteCode: code })).status, 201);

    const taskId = await task(owner, projectId, memberId);
    const rivalTask = await task(outsider, otherId, outsiderId);
    const link = { id: taskId, required: true, submissionRequired: true };
    assert.equal((await request(app).get(base)).status, 401);
    assert.equal((await outsider.get(base)).status, 404);
    assert.equal((await member.post(base).send({ title: '금지', dueAt: soon })).status, 403);
    assert.equal(
      (
        await owner
          .post(base)
          .send({ title: '잘못된 연결', dueAt: soon, tasks: [{ ...link, id: rivalTask }] })
      ).status,
      400,
    );
    assert.equal(
      (await owner.post(base).send({ title: '잘못된 담당자', dueAt: soon, assigneeId: outsiderId }))
        .status,
      400,
    );
    assert.equal(
      (await owner.post(base).send({ title: '시간대 없음', dueAt: '2026-12-18T15:00' })).status,
      400,
    );

    const created = await owner
      .post(base)
      .send({ title: '자료 조사', dueAt: soon, tasks: [link], assigneeId: memberId });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const route = `${base}/${created.body.id}`;
    assert.equal((await member.patch(route).send({ revision: 1, status: 'completed' })).status, 403);
    assert.equal((await outsider.get(route + '/history')).status, 404);
    assert.equal(
      (
        await outsider
          .patch(`${otherBase}/${created.body.id}`)
          .send({ revision: 1, title: '다른 프로젝트' })
      ).status,
      404,
    );
    assert.deepEqual((await outsider.get(otherBase)).body.milestones, []);
    assert.equal(
      (await owner.post(base).send({ title: '같은 업무 다시 연결', dueAt: soon, tasks: [link] })).status,
      409,
    );
    const milestone = async () => {
      const response = await member.get(base);
      assert.equal(response.status, 200, JSON.stringify(response.body));
      return response.body.milestones.find((item) => item.id === created.body.id);
    };
    let item = await milestone();
    assert.equal(item.effectiveStatus, 'planned');
    assert.equal(item.completionReady, false);
    assert.notEqual(item.due_at, item.tasks[0].due_at);
    assert.equal(
      (await owner.patch(route).send({ revision: item.revision, status: 'completed' })).body.error,
      'MILESTONE_NOT_READY',
    );

    assert.equal(
      (await member.patch(`/api/work/tasks/${taskId}`).send({ status: 'completed' })).status,
      200,
    );
    item = await milestone();
    assert.equal(item.effectiveStatus, 'in_progress');
    assert.equal(item.completionReady, false);
    assert.equal(item.tasks[0].submitted, false);
    assert.equal(
      (
        await member
          .post(`/api/work/tasks/${taskId}/submission-links`)
          .send({ url: 'https://example.com/result' })
      ).status,
      201,
    );
    item = await milestone();
    assert.equal(item.completionReady, true);
    assert.equal(item.effectiveStatus, 'in_progress');

    const edit = await owner.patch(route).send({ revision: item.revision, dueAt: past, order: 2 });
    assert.equal(edit.status, 200, JSON.stringify(edit.body));
    assert.equal(
      (await owner.patch(route).send({ revision: item.revision, title: '오래된 수정' })).body.error,
      'MILESTONE_CHANGED',
    );
    item = await milestone();
    assert.equal(item.effectiveStatus, 'delayed');
    assert.equal(item.due_at, past);
    const changedNotifications = async () =>
      (await member.get(`/api/projects/${projectId}/notifications`)).body.notifications;
    const notifications = await changedNotifications();
    const overdueCount = health.body.features.reminders ? 1 : 0;
    assert.equal(notifications.filter((item) => item.event_type === 'milestone_overdue').length, overdueCount);
    assert.equal(
      notifications.filter((item) => item.event_type === 'milestone_schedule_changed').length,
      1,
    );
    assert.equal(
      (await changedNotifications()).filter((item) => item.event_type === 'milestone_overdue').length,
      overdueCount,
    );

    assert.equal(
      (await owner.patch(route).send({ revision: item.revision, status: 'completed' })).status,
      200,
    );
    item = await milestone();
    assert.equal(item.effectiveStatus, 'completed');
    assert.ok(item.completed_at);
    const history = await member.get(route + '/history');
    assert.deepEqual(
      history.body.history.map((entry) => entry.action),
      ['completed', 'updated', 'created'],
    );
    assert.equal(history.body.history[2].snapshot.tasks[0].task_id, taskId);
    const summary = await member.get(base + '?summary=1');
    assert.deepEqual(summary.body.summary, (await member.get(base)).body.summary);
    assert.equal(summary.body.summary.progress, 100);
    assert.equal(
      (await changedNotifications()).filter((entry) => entry.event_type === 'milestone_completed')
        .length,
      1,
    );

    assert.equal((await owner.delete(route).send({ revision: item.revision })).status, 204);
    assert.equal((await pool.query('SELECT 1 FROM tasks WHERE id=$1', [taskId])).rowCount, 1);
    assert.equal(
      (await pool.query('SELECT 1 FROM task_submission_links WHERE task_id=$1', [taskId])).rowCount,
      1,
    );
    assert.equal(
      (await pool.query('SELECT 1 FROM milestone_tasks WHERE task_id=$1', [taskId])).rowCount,
      0,
    );
    assert.equal(
      (
        await pool.query("SELECT 1 FROM milestone_history WHERE milestone_id=$1 AND action='deleted'", [
          item.id,
        ])
      ).rowCount,
      1,
    );

    const auto = await owner
      .post(base)
      .send({ title: '자동 완료', dueAt: later, tasks: [link], completionMode: 'automatic' });
    assert.equal(auto.status, 201);
    const presentation = await owner
      .post(base)
      .send({ title: '최종 발표', dueAt: later, completionMode: 'automatic' });
    assert.equal(presentation.status, 201);
    const roadmap = (await member.get(base)).body;
    const automatic = roadmap.milestones.find((entry) => entry.id === auto.body.id);
    assert.equal(automatic.completionReady, true);
    assert.equal(automatic.effectiveStatus, health.body.features.reminders ? 'completed' : 'in_progress');
    const meeting = roadmap.milestones.find((entry) => entry.id === presentation.body.id);
    assert.equal(meeting.effectiveStatus, 'planned');
    assert.equal(
      (
        await owner
          .patch(`${base}/${meeting.id}`)
          .send({ revision: meeting.revision, status: 'completed' })
      ).status,
      200,
    );

    // The existing work UI has no task deletion endpoint. Verify the database cascade with a test-only task.
    await pool.query('DELETE FROM tasks WHERE project_id=$1 AND id=$2', [projectId, taskId]);
    const refreshed = (await member.get(base)).body.milestones.find(
      (entry) => entry.id === auto.body.id,
    );
    assert.deepEqual(refreshed.tasks, []);
  } finally {
    if (projects.length) await pool.query('DELETE FROM projects WHERE id=ANY($1::uuid[])', [projects]);
    if (users.length) await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [users]);
  }
});
