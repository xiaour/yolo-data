import assert from 'node:assert/strict';
import test from 'node:test';
import { withSkillServer } from './fixtures/skillServer.js';

async function valid(application, name = '销售额') {
  const source = await application.database.dataSourceRepository.saveDataSourceAsync({
    code: 'test-source', name: '测试数据源', dbType: 'MYSQL', host: '127.0.0.1', port: 3306,
    databaseName: 'test', username: 'test', status: 1,
  });
  const dataset = await application.database.saveBusinessDatasetAsync({
    code: 'test-sales', name: '测试销售明细', datasourceId: source.id,
    schemaName: 'sales', primaryTable: 'orders', status: 1,
  });
  await application.database.replaceDatasetFieldsAsync(dataset.id, [
    { fieldName: 'id', displayName: '订单编号', dataType: 'BIGINT', semanticType: 'NUMBER', role: 'IDENTIFIER', aggregator: 'NONE' },
    { fieldName: 'day', displayName: '日期', dataType: 'DATE', semanticType: 'DATE', role: 'TIME', aggregator: 'NONE' },
    { fieldName: 'region', displayName: '区域', dataType: 'VARCHAR', semanticType: 'STRING', role: 'DIMENSION', aggregator: 'NONE' },
    { fieldName: 'amount', displayName: '销售额', dataType: 'DECIMAL', semanticType: 'NUMBER', role: 'METRIC', aggregator: 'SUM' },
  ]);
  return { name, raw: { semanticDefinition: { schemaVersion: 1, datasetId: dataset.id,
    timeField: 'day', grain: ['id'], allowedDimensions: ['region'],
    metrics: [{ field: 'amount', aggregator: 'SUM' }] } } };
}

test('local indicators accept only the versioned semantic definition', async () => {
  await withSkillServer(async ({ application, request, login }) => {
    const cookie = await login('admin');
    const body = await valid(application, '新销售额');
    const created = await request('/api/local-indicators', {
      cookie,
      method: 'POST',
      body,
    });
    assert.equal(created.response.status, 200, JSON.stringify(created.data));
    assert.equal(created.data.raw.semanticDefinition.schemaVersion, 1);
    assert.equal('bizName' in created.data, false);
    const rejectedLegacy = await request('/api/local-indicators', {
      cookie,
      method: 'POST',
      body: { name: '旧销售额', bizName: 'legacy_sales', indicatorLevel: 'ATOMIC', metrics: [{ metricBizName: 'amount' }] },
    });
    assert.equal(rejectedLegacy.response.status, 400);
  });
});

test('local indicator writes reject malformed payloads without changing catalog or audit history', async () => {
  await withSkillServer(async ({ application, request, login }) => {
    const cookie = await login('admin');
    const payload = await valid(application);
    const created = await request('/api/local-indicators', { cookie, method: 'POST', body: payload });
    assert.equal(created.response.status, 200);
    const route = `/api/local-indicators/${encodeURIComponent(created.data.id)}`;
    const before = await application.database.localIndicators.getAsync(created.data.id);
    const auditCount = () => application.database.db.prepare('SELECT COUNT(*) AS count FROM audit_logs').get().count;
    const originalAudits = auditCount();
    const malformed = [null, [], 'text', 123, {},
      { ...payload, name: {} }, { ...payload, name: '  ' },
      { ...payload, description: {} },
      ...[null, true, false, 2, 'false', {}, []].map((status) => ({ ...payload, status })),
      { ...payload, raw: [] },
      { ...payload, raw: { semanticDefinition: { ...payload.raw.semanticDefinition, schemaVersion: 0 } } },
    ];
    for (const body of malformed) {
      for (const [url, method] of [['/api/local-indicators', 'POST'], [route, 'PUT']]) {
        const result = await request(url, { cookie, method, body });
        assert.equal(result.response.status, 400, `${method}: ${JSON.stringify(body)}`);
        assert.equal(await application.database.localIndicators.countAsync(), 1);
        assert.deepEqual(await application.database.localIndicators.getAsync(created.data.id), before);
        assert.equal(auditCount(), originalAudits);
      }
    }
  });
});

test('local indicator lifecycle normalizes numeric statuses and enforces session ACL in the always-local catalog', async () => {
  await withSkillServer(async ({ application, request, login }) => {
    const admin = await login('admin');
    const analyst = await login('east_manager');
    const payload = await valid(application);
    const created = await request('/api/local-indicators', {
      cookie: admin, method: 'POST', body: { ...payload, status: '0' },
    });
    assert.equal(created.response.status, 200);
    assert.equal(created.data.status, 0);
    const route = `/api/local-indicators/${encodeURIComponent(created.data.id)}`;
    for (const [url, method] of [['/api/local-indicators', 'POST'], [route, 'PUT'], [route, 'DELETE']]) {
      const anonymous = await request(url, { method, body: payload, headers: { 'x-user-id': '1' } });
      assert.equal(anonymous.response.status, 401);
      const denied = await request(url, { cookie: analyst, method, body: payload, headers: { 'x-user-id': '1' } });
      assert.equal(denied.response.status, 403);
    }
    assert.equal((await application.database.localIndicators.getAsync(created.data.id)).status, 0);
    for (const status of [1, '0', '1', 0]) {
      const updated = await request(route, { cookie: admin, method: 'PUT', body: { ...payload, status } });
      assert.equal(updated.response.status, 200);
      assert.equal(updated.data.status, Number(status));
    }
    assert.equal((await request(route, { cookie: admin, method: 'DELETE' })).response.status, 200);
    assert.equal(await application.database.localIndicators.countAsync(), 0);
    assert.equal((await request(route, { cookie: admin, method: 'PUT', body: payload })).response.status, 404);
  });
});

test('mounting an existing indicator only updates theme indicatorIds', async () => {
  await withSkillServer(async ({ application, request, login }) => {
    const admin = await login('admin');
    const payload = await valid(application);
    const created = await request('/api/local-indicators', {
      cookie: admin, method: 'POST', body: payload,
    });
    assert.equal(created.response.status, 200);

    const theme = application.database.getTheme(1);
    const mounted = await request(`/api/themes/${theme.id}`, {
      cookie: admin,
      method: 'PUT',
      body: { indicatorIds: [created.data.id] },
    });

    assert.equal(mounted.response.status, 200, JSON.stringify(mounted.data));
    assert.deepEqual(mounted.data.indicatorIds, [created.data.id]);
    assert.equal(mounted.data.name, theme.name);
    assert.equal(mounted.data.description, theme.description);
    assert.equal(mounted.data.systemPrompt, theme.systemPrompt);
    assert.deepEqual(mounted.data.businessDatasetIds, theme.businessDatasetIds);
    assert.deepEqual(mounted.data.modelIds, theme.modelIds);
    assert.deepEqual(
      application.database.getTheme(theme.id).indicatorIds,
      [created.data.id],
    );
  });
});
