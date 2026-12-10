import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { PlatformDatabase } from '../src/database.js';
import { LocalIndicatorRepository } from '../src/localIndicatorRepository.js';

test('local indicator repository supports create, list, update and delete', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'metric-local-indicators-'));
  const database = new PlatformDatabase(path.join(directory, 'test.db'));
  const repository = new LocalIndicatorRepository(database.db, database);

  const created = await repository.save({
    name: '本地销售额',
    raw: { semanticDefinition: { schemaVersion: 1, datasetId: 1, timeField: 'day', grain: ['id'],
      aliases: ['本地销售额'], allowedDimensions: ['region'], metrics: [{ field: 'amount', aggregator: 'SUM' }] } },
  });

  assert.match(created.id, /^local:/);
  assert.equal(await repository.countAsync(), 1);
  assert.equal((await repository.getAsync(created.id)).name, '本地销售额');
  assert.deepEqual(created.metrics, [{ metricName: '本地销售额', metricBizName: 'amount', aggregator: 'SUM' }]);
  assert.deepEqual(created.dimensions, [{ dimensionName: 'region', dimensionBizName: 'region' }]);

  const updated = await repository.save({
    ...created,
    name: '本地含税销售额',
  }, created.id);
  assert.equal(updated.name, '本地含税销售额');
  assert.equal(await repository.countAsync(), 1);

  assert.equal(await repository.deleteAsync(created.id), true);
  assert.equal(await repository.countAsync(), 0);
  await database.closeAsync();
});

test('unversioned historical indicator rows are ignored by the current catalog', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'metric-local-indicators-legacy-'));
  const database = new PlatformDatabase(path.join(directory, 'test.db'));
  const repository = new LocalIndicatorRepository(database.db, database);
  database.db.prepare(`INSERT INTO local_indicators
    (id, name, biz_name, type_id, type_name, indicator_level, business_caliber, description,
     owner, department, status, metrics_json, dimensions_json, models_json, raw_json, synced_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run('local:historical', '旧版销售额', 'old_sales', 'sales', '经营指标', 'ATOMIC', '旧口径', '',
      '旧负责人', '旧部门', 1, '[{"metricBizName":"amount"}]', '[]', '[]', '{}', 'now', 'now');

  assert.equal(await repository.getAsync('local:historical'), null);
  assert.deepEqual(await repository.listAsync(), []);
  assert.equal(await repository.countAsync(), 0);
  await database.closeAsync();
});
