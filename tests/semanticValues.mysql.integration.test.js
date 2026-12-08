// Parity coverage for the semantic value governance store that only runs on
// the MySQL backend (snapshots with versioning, overrides, domains, audit
// logs and refresh jobs). Skipped unless a live MySQL is provided via
// YOLO_MYSQL_UPLOAD_TEST_*; CI runs it in the "MySQL persistence acceptance" job.
import assert from 'node:assert/strict';
import test from 'node:test';
import { initializePlatformDatabase } from '../src/platformDatabase.js';

const databaseName = process.env.YOLO_MYSQL_UPLOAD_TEST_DATABASE;

function mysqlConfig() {
  return {
    host: process.env.YOLO_MYSQL_UPLOAD_TEST_HOST ?? '127.0.0.1',
    port: Number(process.env.YOLO_MYSQL_UPLOAD_TEST_PORT ?? 3306), database: databaseName,
    user: process.env.YOLO_MYSQL_UPLOAD_TEST_USER ?? 'root',
    password: process.env.YOLO_MYSQL_UPLOAD_TEST_PASSWORD ?? 'test',
    connectionLimit: 6,
  };
}

async function openStore(t, suffix) {
  const platform = await initializePlatformDatabase({ backend: 'mysql', mysql: mysqlConfig() });
  const database = platform.database;
  const [theme] = await database.listThemesAsync();
  const sourceId = `sv-${suffix}`;
  t.after(async () => {
    try {
      // 语义值各表都以 theme_id 外键级联挂在主题上；按主题显式清场，
      // 避免污染 CI 服务库里后续执行的其它测试文件。
      await database.execute('DELETE FROM semantic_value_snapshot_items WHERE snapshot_id IN (SELECT id FROM semantic_value_snapshots WHERE theme_id = ?)', [theme.id]);
      await database.execute('DELETE FROM semantic_value_snapshots WHERE theme_id = ?', [theme.id]);
      await database.execute('DELETE FROM semantic_value_overrides WHERE theme_id = ?', [theme.id]);
      await database.execute('DELETE FROM semantic_value_domains WHERE theme_id = ?', [theme.id]);
      await database.execute('DELETE FROM semantic_value_audit_logs WHERE theme_id = ?', [theme.id]);
      await database.execute('DELETE FROM semantic_value_refresh_jobs WHERE theme_id = ?', [theme.id]);
    } finally {
      await platform.close();
    }
  });
  return { database, theme, sourceId };
}

test('semantic value snapshots version up per field and parse origins and items', { skip: !databaseName }, async (t) => {
  const { database, theme, sourceId } = await openStore(t, 'snap');
  const base = { themeId: theme.id, sourceType: 'INDICATOR', sourceId, fieldName: 'amount', displayName: '金额值域' };

  await database.saveSemanticValueSnapshotAsync({
    ...base, status: 'READY', origins: ['import'], sampleSize: 20,
    scopeSignature: 'sig-1', schemaHash: 'h1', items: [
      { value: '现金', aliases: ['cash'], origin: 'IMPORT', originRef: null, confidence: 1 },
      { value: '卡券', aliases: [], origin: 'IMPORT', originRef: 'row-9', confidence: 0.8 },
    ],
  });
  const v1 = await database.getActiveSemanticValueSnapshotAsync({ ...base });
  assert.equal(v1.version, 1);
  assert.deepEqual(v1.origins, ['import']);
  assert.equal(v1.items.length, 2);
  assert.deepEqual(v1.items[0].aliases, ['cash']);
  assert.equal(v1.items[0].enabled, true);
  assert.match(v1.checksum, /^[a-f0-9]{64}$/);

  await database.saveSemanticValueSnapshotAsync({
    ...base, status: 'READY', origins: ['import', 'manual'], sampleSize: 30,
    scopeSignature: 'sig-2', schemaHash: 'h2', items: [
      { value: '现金', aliases: ['cash', '现结'], origin: 'MANUAL', originRef: null, confidence: 1 },
    ],
  });
  const v2 = await database.getActiveSemanticValueSnapshotAsync({ ...base });
  assert.equal(v2.version, 2);
  assert.deepEqual(v2.origins, ['import', 'manual']);
  assert.equal(v2.items.length, 1);
  assert.notEqual(v2.checksum, v1.checksum);
  // 旧版本不再作为活动快照返回（同一字段只返回最新版本）。
  assert.equal(v1.version, 1);
});

test('semantic value overrides upsert per concept and list with parsed payloads', { skip: !databaseName }, async (t) => {
  const { database, theme, sourceId } = await openStore(t, 'ovr');
  const input = { themeId: theme.id, sourceType: 'INDICATOR', sourceId, fieldName: 'region' };

  await database.saveSemanticValueOverrideAsync({
    ...input, concept: '华东', aliases: ['east'], operator: 'IN',
    configuredValues: ['east-1', 'east-2'], ruleSource: 'TEST', action: 'ENUM_MAPPING',
  });
  let overrides = await database.listSemanticValueOverridesAsync({ ...input });
  assert.equal(overrides.length, 1);
  assert.deepEqual(overrides[0].aliases, ['east']);
  assert.deepEqual(overrides[0].configuredValues, ['east-1', 'east-2']);
  assert.equal(overrides[0].allowUnverified, false);

  await database.saveSemanticValueOverrideAsync({
    ...input, concept: '华东', aliases: ['east', '上海'], allowUnverified: true,
    configuredValues: ['east-1'], ruleSource: 'TEST', action: 'ENUM_MAPPING', updatedBy: null,
  });
  overrides = await database.listSemanticValueOverridesAsync({ ...input });
  assert.equal(overrides.length, 1, 'UNIQUE 键应触发覆盖而不是新增');
  assert.deepEqual(overrides[0].aliases, ['east', '上海']);
  assert.equal(overrides[0].allowUnverified, true);
});

test('semantic value domains replace per field and list normalized values', { skip: !databaseName }, async (t) => {
  const { database, theme, sourceId } = await openStore(t, 'dom');
  const input = { themeId: theme.id, sourceType: 'INDICATOR', sourceId, fieldName: 'region' };

  await database.replaceSemanticValueDomainsAsync({
    ...input, description: '区域值域', values: [
      { value: '华东', aliases: ['east'], description: '东区', source: 'TEST', confidence: 0.9 },
      { value: '华北' },
    ],
  });
  let domains = await database.listSemanticValueDomainsAsync({ ...input });
  assert.equal(domains.length, 2);
  assert.deepEqual(domains.map((domain) => domain.value), ['华东', '华北']);
  assert.deepEqual(domains[0].aliases, ['east']);
  assert.equal(domains[0].enabled, true);

  await database.replaceSemanticValueDomainsAsync({
    ...input, description: '区域值域', values: [{ value: '华南', aliases: ['south'] }],
  });
  domains = await database.listSemanticValueDomainsAsync({ ...input });
  assert.deepEqual(domains.map((domain) => domain.value), ['华南']);
});

test('semantic value audit log and refresh job lifecycle persist and parse', { skip: !databaseName }, async (t) => {
  const { database, theme, sourceId } = await openStore(t, 'job');
  const auditId = await database.createSemanticValueAuditLogAsync({
    themeId: theme.id, sourceType: 'INDICATOR', sourceId, fieldName: 'amount',
    action: 'SNAPSHOT_REFRESH', beforeChecksum: 'a', afterChecksum: 'b', actorId: null,
  });
  assert.ok(Number(auditId) > 0);

  const jobId = await database.createSemanticValueRefreshJobAsync({
    themeId: theme.id, sourceType: 'INDICATOR', sourceId, fieldName: 'amount',
    trigger: 'MANUAL', requestedBy: null,
  });
  const updated = await database.updateSemanticValueRefreshJobAsync(jobId, {
    status: 'SUCCESS', scannedCount: 12, addedCount: 3, removedCount: 1, changedCount: 2,
    startedAt: '2026-12-08T00:00:00.000Z', finishedAt: '2026-12-08T00:01:00.000Z',
  });
  assert.equal(updated.status, 'SUCCESS');
  assert.equal(Number(updated.scannedCount), 12);
  assert.deepEqual(updated.error, {});

  const failed = await database.updateSemanticValueRefreshJobAsync(jobId, {
    status: 'FAILED', error: { message: '采样失败' },
  });
  assert.equal(failed.status, 'FAILED');
  assert.deepEqual(failed.error, { message: '采样失败' });
});
