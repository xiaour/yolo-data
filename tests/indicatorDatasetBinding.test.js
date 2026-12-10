import assert from 'node:assert/strict';
import test from 'node:test';
import { validateIndicatorDatasetBinding } from '../src/indicatorDatasetBinding.js';

const fields = [
  { fieldName: 'day', displayName: '日期', role: 'TIME', aggregator: 'NONE' },
  { fieldName: 'region', displayName: '区域', role: 'DIMENSION', aggregator: 'NONE' },
  { fieldName: 'amount', displayName: '金额', role: 'METRIC', aggregator: 'SUM' },
  { fieldName: 'id', displayName: '标识', role: 'IDENTIFIER', aggregator: 'NONE' },
];
const datasets = { getDatasetAsync: async id => Number(id) === 3 ? { id: 3, status: 1, schemaName: 'main', primaryTable: 'orders' } : null,
  getDatasetFieldsAsync: async () => fields };
const binding = { schemaVersion: 1, datasetId: 3, timeField: 'day', grain: ['id'], metrics: [{ field: 'amount', aggregator: 'SUM' }], allowedDimensions: ['region'] };

test('an atomic indicator maps to real enabled dataset fields and approved aggregation', async () => {
  assert.equal((await validateIndicatorDatasetBinding({ indicatorLevel: 'ATOMIC', raw: { semanticDefinition: binding } }, datasets)).table, 'main.orders');
});

test('a field disabled since binding cannot be saved as an executable relationship', async () => {
  const store = { ...datasets, getDatasetFieldsAsync: async () => fields.filter(field => field.fieldName !== 'amount') };
  await assert.rejects(validateIndicatorDatasetBinding({ indicatorLevel: 'ATOMIC', raw: { semanticDefinition: binding } }, store), /已启用的数值指标字段/);
});

for (const [name, indicator, expected] of [
  ['unknown dataset', { indicatorLevel: 'ATOMIC', raw: { semanticDefinition: { ...binding, datasetId: 9 } } }, /数据集不存在/],
  ['unknown grain field', { indicatorLevel: 'ATOMIC', raw: { semanticDefinition: { ...binding, grain: ['not_here'] } } }, /粒度包含/],
  ['unsupported aggregation', { indicatorLevel: 'ATOMIC', raw: { semanticDefinition: { ...binding, metrics: [{ field: 'amount', aggregator: 'AVG' }] } } }, /不允许使用 AVG/],
  ['invalid level shape', { indicatorLevel: 'ATOMIC', raw: { semanticDefinition: { ...binding, allowedDimensions: null } } }, /结构无效/],
]) test(`dataset binding rejects ${name}`, async () => {
  await assert.rejects(validateIndicatorDatasetBinding(indicator, datasets), expected);
});

test('legacy unversioned and derived bindings are rejected', async () => {
  const { executableAtomicDefinition } = await import('../src/metricSemantics.js');
  const legacy = { raw: { semanticDefinition: { ...binding, schemaVersion: undefined } } };
  await assert.rejects(validateIndicatorDatasetBinding(legacy, datasets), /结构无效/);
  const indicator = { raw: { semanticDefinition: binding } };
  assert.equal(executableAtomicDefinition(indicator, { id: 3 }, fields).eligible, true);
});
