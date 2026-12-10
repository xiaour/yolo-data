import assert from 'node:assert/strict';
import test from 'node:test';
import { withSkillServer } from './fixtures/skillServer.js';
import { configureAgentDataset } from './fixtures/agentDataset.js';

const schedule = { frequency: 'WEEKLY', weekdays: [1], time: '09:30', timeZone: 'Asia/Shanghai' };

test('authenticated task CRUD and history never expose another account even to an administrator', async () => {
  await withSkillServer(async ({ application, request, login }) => {
    application.scheduledTasks.stop();
    const analyst = await login('east_manager');
    const admin = await login('admin');
    const denied = await request('/api/scheduled-tasks');
    assert.equal(denied.response.status, 401);
    const payload = { themeId: 1, question: '查询昨天销售额', title: '每日业绩', schedule };
    const created = await request('/api/scheduled-tasks', { cookie: analyst, method: 'POST', body: { ...payload, userId: 1 } });
    assert.equal(created.response.status, 200, JSON.stringify(created.data));
    assert.equal(created.data.userId, application.database.getUserByUsername('east_manager').id);
    const path = '/api/scheduled-tasks/' + created.data.id;
    for (const [method, suffix, body] of [['GET', ''], ['GET', '/runs'], ['DELETE', ''], ['POST', '/run'], ['PUT', '', payload], ['PUT', '/status', { enabled: false }]]) {
      assert.equal((await request(path + suffix, { cookie: admin, method, body })).response.status, 404, method + suffix);
    }
    assert.equal((await request('/api/scheduled-tasks', { cookie: admin })).data.total, 0);
    const updated = await request(path, { cookie: analyst, method: 'PUT', body: { ...payload, schedule: { frequency: 'MONTHLY', dayOfMonth: 1, time: '10:00' } } });
    assert.equal(updated.data.schedule.frequency, 'MONTHLY');
    assert.equal((await request(path + '/status', { cookie: analyst, method: 'PUT', body: { enabled: false } })).data.enabled, false);
    assert.equal((await request(path, { cookie: analyst, method: 'DELETE' })).data.deleted, true);
    assert.equal((await request(path, { cookie: analyst })).response.status, 404);
  });
});

test('natural-language form parsing creates a draft and never silently persists it', async () => {
  await withSkillServer(async ({ application, request, login }) => {
    application.scheduledTasks.stop();
    const cookie = await login('east_manager');
    const parsed = await request('/api/scheduled-tasks/interpret', { cookie, method: 'POST',
      body: { themeId: 1, text: '每月1号上午10点分析上个月各业务类型的业绩占比' } });
    assert.equal(parsed.response.status, 200);
    assert.equal(parsed.data.schedule.time, '10:00');
    assert.equal(parsed.data.question, '分析上个月各业务类型的业绩占比');
    assert.deepEqual(parsed.data.missing, []);
    assert.equal((await request('/api/scheduled-tasks', { cookie })).data.total, 0);
    const incomplete = await request('/api/scheduled-tasks/interpret', { cookie, method: 'POST', body: { themeId: 1, text: '创建每天的销售报告任务' } });
    assert.ok(incomplete.data.missing.length);
  });
});

for (const stream of [false, true]) test('Agent entrance creates a scheduled task without running a data query: ' + (stream ? 'stream' : 'sync'), async () => {
  await withSkillServer(async ({ application, request, login, baseUrl }) => {
    application.scheduledTasks.stop();
    application.agent.answer = async () => { throw new Error('scheduling must not run a business query'); };
    const cookie = await login('east_manager');
    const session = await application.agent.createSessionAsync({ userId: application.database.getUserByUsername('east_manager').id, themeId: 1 });
    const body = { sessionId: session.id, question: '每天早上8点查询昨天销售额', requestKey: 'chat-task-unique-key' };
    let result;
    if (stream) {
      const response = await fetch(baseUrl + '/api/chat/query/stream', { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const events = (await response.text()).trim().split('\n').map(line => JSON.parse(line));
      assert.equal(events.some(event => event.type === 'stream_error'), false, JSON.stringify(events));
      result = events.find(event => event.type === 'final').answer;
    } else {
      const response = await request('/api/chat/query', { cookie, method: 'POST', body });
      assert.equal(response.response.status, 200, JSON.stringify(response.data)); result = response.data;
    }
    assert.ok(result.scheduledTask.id);
    assert.equal(result.scheduledTask.question, '查询昨天销售额');
    assert.equal(result.scheduledTask.schedule.time, '08:00');
    assert.equal(result.sessionId, session.id);
    const messages = await application.agent.memory.listMessagesAsync(session.id, result.scheduledTask.userId);
    assert.equal(messages.length, 2);
    assert.equal(messages.at(-1).result.scheduledTask.id, result.scheduledTask.id);
    const listed = await request('/api/scheduled-tasks', { cookie });
    assert.equal(listed.data.total, 1);
  });
});

test('unattended run uses the same contract, SQL, row permissions and workspace as interactive querying', async () => {
  await withSkillServer(async ({ application, request, login }) => {
    application.scheduledTasks.stop();
    configureAgentDataset(application);
    const user = application.database.getUserByUsername('east_manager');
    const theme = application.database.listThemes().find(item => item.name === '经营总览');
    application.agent.harnessFactory = { forTheme: () => ({ mode: 'test', model: 'test', capabilities: {},
      run: async ({ executeTool }) => {
        const datasetId = application.testDataset.id;
        await executeTool('get_business_dataset_definition', { datasetId });
        const plan = await executeTool('compile_query_contract', { sourceType: 'BUSINESS_DATASET', datasetId,
          conditions: [{ id: 'm', sourceText: '销售额', kind: 'METRIC', status: 'RESOLVED' }],
          metricFields: [{ field: 'sales_amount', sourceText: '销售额', aggregator: 'SUM', conditionIds: ['m'] }] });
        assert.equal(plan.valid, true, JSON.stringify(plan.issues));
        await executeTool('execute_query_contract', { contractId: plan.contractId });
        return { content: '模型内容不得替代验证后的数值', trace: [] };
      } }) };
    const cookie = await login('east_manager');
    const created = await request('/api/scheduled-tasks', { cookie, method: 'POST', body: {
      themeId: theme.id, title: '每日销售额', question: '查询销售额', schedule: { frequency: 'DAILY', time: '08:00' },
    } });
    assert.equal(created.response.status, 200, JSON.stringify(created.data));
    application.scheduledTasks.stopped = false;
    const started = await request(`/api/scheduled-tasks/${created.data.id}/run`, { cookie, method: 'POST' });
    assert.equal(started.response.status, 200, JSON.stringify(started.data));
    await application.scheduledTasks.drain();
    const history = await request(`/api/scheduled-tasks/${created.data.id}/runs`, { cookie });
    const run = history.data.items[0];
    assert.equal(run.status, 'SUCCESS', JSON.stringify(run));
    const messages = await application.agent.memory.listMessagesAsync(run.sessionId, user.id);
    const answer = messages.at(-1).result;
    assert.equal(answer.answerEvidence.grounded, true);
    assert.equal(answer.data.rows[0].sales_amount, 1442);
    assert.ok(answer.executionResults[0].artifactId);
    const artifact = await application.workspace.getArtifactAsync({ artifactId: answer.executionResults[0].artifactId, userId: user.id });
    assert.equal(artifact.sessionId, run.sessionId);
    assert.ok(application.testStatements.some(statement => statement.values.includes('华东')));
  });
});

test('chat scheduling resolves explicit references but never substitutes the phrase 这个月', async () => {
  await withSkillServer(async ({ application, request, login }) => {
    application.scheduledTasks.stop();
    const user = application.database.getUserByUsername('east_manager');
    const cookie = await login(user.username);
    const session = await application.agent.createSessionAsync({ userId: user.id, themeId: 1 });
    await application.agent.memory.appendAssistantMessageAsync(session.id, user.id, '上月结果', { resolvedQuestion: '上个月销售额是多少' });
    const create = question => request('/api/chat/query', { cookie, method: 'POST', body: { sessionId: session.id, question } });
    const referenced = await create('将刚才这个分析每天8点自动执行');
    assert.equal(referenced.data.scheduledTask.question, '上个月销售额是多少');
    const independent = await create('每天9点分析这个月销售额');
    assert.equal(independent.data.scheduledTask.question, '分析这个月销售额');
    const missing = await create('帮我创建定时任务');
    assert.equal(missing.data.scheduledTask, null);
    assert.ok(missing.data.scheduleDraft.missing.length);
    assert.equal((await request('/api/scheduled-tasks', { cookie })).data.total, 2);
  });
});
