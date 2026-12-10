import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { PlatformDatabase } from '../src/database.js';
import { ScheduledTaskService } from '../src/scheduledTaskService.js';
import { ScheduledTaskRepository } from '../src/scheduledTaskRepository.js';

async function fixture(t, overrides = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'yolo-task-'));
  const database = new PlatformDatabase(path.join(directory, 'test.db'));
  const user = database.getUserByUsername('east_manager');
  const theme = database.listThemes()[0];
  let now = new Date('2026-12-08T00:00:00Z');
  let denied = false;
  let calls = [];
  let session = 100;
  const agent = {
    resolveContextAsync: async () => {
      if (denied) throw Object.assign(new Error('权限已撤销'), { statusCode: 403 });
      return { user, theme };
    }, requireEnabledTheme: () => {}, resolveThemeModel: async () => ({}),
    createSessionAsync: async () => ({ id: session++ }),
    answer: async options => { calls.push(options); return { message: '验证后的销售额', messageId: 1, deterministic: true, answerEvidence: { grounded: true } }; },
    ...overrides,
  };
  const service = new ScheduledTaskService({ database, agent, now: () => now, config: { enabled: false, timeoutMs: 200 } });
  t.after(async () => { service.stop(); await service.drain(); await database.closeAsync(); fs.rmSync(directory, { recursive: true, force: true }); });
  const input = { themeId: theme.id, title: '日报', question: '查询昨天销售额', schedule: { frequency: 'DAILY', time: '08:01' } };
  return { database, databaseFile: path.join(directory, 'test.db'), service, agent, user, input, calls, setNow: value => { now = new Date(value); }, deny: () => { denied = true; } };
}

test('tasks are owned, persistent and creation request keys are idempotent', async t => {
  const f = await fixture(t);
  const a = await f.service.save(f.user.id, { ...f.input, requestKey: 'same-request-1' });
  const b = await f.service.save(f.user.id, { ...f.input, requestKey: 'same-request-1' });
  assert.equal(a.id, b.id);
  assert.equal((await new ScheduledTaskRepository(f.database).list(f.user.id)).total, 1);
  await assert.rejects(f.service.owned(a.id, 999), error => error.statusCode === 404);
  assert.equal((await f.service.repository.list(999)).items.length, 0);
});

test('concurrent due ticks claim a task once, create a new session and preserve relative question', async t => {
  const f = await fixture(t);
  const task = await f.service.save(f.user.id, f.input);
  f.setNow('2026-12-08T00:02:00Z');
  await Promise.all([f.service.tick(), f.service.tick()]);
  await f.service.drain();
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].question, '查询昨天销售额');
  assert.equal(f.calls[0].forceNewTask, true);
  const run = (await f.service.repository.runs(task.id, f.user.id)).items[0];
  assert.equal(run.status, 'SUCCESS'); assert.equal(run.sessionId, 100);
  assert.equal((await f.service.owned(task.id, f.user.id)).nextRunAt, '2026-12-09T00:01:00.000Z');
  await f.service.tick(); await f.service.drain(); assert.equal(f.calls.length, 1);
});

test('two repositories on the same store cannot claim the same due task', async t => {
  const f = await fixture(t);
  const task = await f.service.save(f.user.id, f.input);
  const second = new ScheduledTaskRepository(f.database);
  const results = await Promise.all([f.service.repository.claim(task, 'SCHEDULED', new Date('2026-12-08T00:02:00Z')),
    second.claim(task, 'SCHEDULED', new Date('2026-12-08T00:02:00Z'))]);
  assert.equal(results.filter(Boolean).length, 1);
});

test('pause skips future triggers, resume computes a fresh schedule and soft deletion preserves sessions', async t => {
  const f = await fixture(t);
  const task = await f.service.save(f.user.id, f.input);
  await f.service.setEnabled(task.id, f.user.id, false);
  f.setNow('2026-12-10T01:00:00Z'); await f.service.tick(); assert.equal(f.calls.length, 0);
  const resumed = await f.service.setEnabled(task.id, f.user.id, true);
  assert.equal(resumed.nextRunAt, '2026-12-11T00:01:00.000Z');
  await f.service.remove(task.id, f.user.id); await f.service.tick();
  assert.equal((await f.service.repository.list(f.user.id)).total, 0);
});

test('latest authorization is checked again at execution; revoked permissions never reach Agent answer', async t => {
  const f = await fixture(t);
  const task = await f.service.save(f.user.id, f.input);
  f.deny(); f.setNow('2026-12-08T00:02:00Z');
  await f.service.tick(); await f.service.drain();
  assert.equal(f.calls.length, 0);
  const run = (await f.service.repository.runs(task.id, f.user.id)).items[0];
  assert.equal(run.status, 'FAILED'); assert.match(run.error, /权限/);
});

test('clarification cannot count as successful unattended analysis', async t => {
  const f = await fixture(t, { answer: async () => ({ clarification: { prompt: '请确认' }, message: '请确认' }) });
  const task = await f.service.save(f.user.id, f.input);
  await f.service.runNow(task.id, f.user.id); await f.service.drain();
  assert.equal((await f.service.repository.runs(task.id, f.user.id)).items[0].status, 'NEEDS_INPUT');
});

test('expired runs are interrupted, and missed history never produces a catch-up storm', async t => {
  const f = await fixture(t);
  const task = await f.service.save(f.user.id, f.input);
  const runId = await f.service.repository.claim(task, 'SCHEDULED', new Date('2026-12-08T00:02:00Z'));
  f.setNow('2026-12-12T02:00:00Z');
  await f.service.tick(); await f.service.drain();
  const runs = (await f.service.repository.runs(task.id, f.user.id)).items;
  assert.equal(runs.find(run => run.id === runId).status, 'INTERRUPTED');
  assert.equal(f.calls.length, 1);
  assert.equal((await f.service.owned(task.id, f.user.id)).nextRunAt, '2026-12-13T00:01:00.000Z');
});

test('manual launch respects concurrency and a running task cannot be edited', async t => {
  let finish;
  const f = await fixture(t, { answer: async () => new Promise(resolve => { finish = resolve; }) });
  f.service.config.concurrency = 1;
  const task = await f.service.save(f.user.id, f.input);
  await f.service.runNow(task.id, f.user.id);
  await assert.rejects(f.service.runNow(task.id, f.user.id), error => error.statusCode === 429);
  await assert.rejects(f.service.save(f.user.id, { ...f.input, title: '改名' }, task.id), error => error.statusCode === 409);
  finish({ message: '结果', deterministic: true }); await f.service.drain();
});

test('timeout terminates run records even when an upstream promise ignores cancellation', async t => {
  let settle;
  const f = await fixture(t, { answer: async () => new Promise(resolve => { settle = resolve; }) });
  f.service.config.timeoutMs = 20;
  const task = await f.service.save(f.user.id, f.input);
  await f.service.runNow(task.id, f.user.id);
  const keepAlive = setTimeout(() => {}, 1000);
  try { await f.service.drain(); } finally { clearTimeout(keepAlive); }
  const run = (await f.service.repository.runs(task.id, f.user.id)).items[0];
  assert.equal(run.status, 'INTERRUPTED');
  assert.match(run.error, /超时/);
  assert.equal((await f.service.owned(task.id, f.user.id)).running, false);
  settle({ message: '迟到结果', deterministic: true });
  await Promise.resolve();
  assert.equal((await f.service.repository.runs(task.id, f.user.id)).items[0].status, 'INTERRUPTED');
});

test('service stop cancels active runs and releases their leases', async t => {
  const f = await fixture(t, { answer: async () => new Promise(() => {}) });
  const task = await f.service.save(f.user.id, f.input);
  await f.service.runNow(task.id, f.user.id);
  f.service.stop(); await f.service.drain();
  assert.equal((await f.service.repository.runs(task.id, f.user.id)).items[0].status, 'INTERRUPTED');
  assert.equal((await f.service.owned(task.id, f.user.id)).running, false);
});

test('independent database connections and stale snapshots cannot acquire an already claimed task', async t => {
  const f = await fixture(t);
  const task = await f.service.save(f.user.id, f.input);
  const secondDb = new PlatformDatabase(f.databaseFile);
  const second = new ScheduledTaskRepository(secondDb);
  const changed = await f.service.save(f.user.id, { ...f.input, schedule: { frequency: 'DAILY', time: '09:00' } }, task.id);
  try {
    assert.equal(await second.claim(task, 'SCHEDULED', new Date('2026-12-08T00:02:00Z')), null);
    const results = await Promise.all([f.service.repository.claim(changed, 'MANUAL'), second.claim(changed, 'MANUAL')]);
    assert.equal(results.filter(Boolean).length, 1);
  } finally { await secondDb.closeAsync(); }
});
