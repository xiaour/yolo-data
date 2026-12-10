import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { QueryContractCompiler } from '../src/queryContractCompiler.js';
import { SemanticCompiler } from '../src/semanticCompiler.js';
import { applyColumnPolicies } from '../src/permissions.js';
import { dialectDataset } from './fixtures/dialectDataset.js';
import { buildDatasetQuery } from '../src/datasetQueryCompiler.js';
import { applyDerivedMetrics } from '../src/derivedMetrics.js';
import { normalizeDerivedMetrics } from '../src/derivedMetricNormalize.js';
import { buildQueryContract, stabilizeQueryResult, queryFingerprint } from '../src/queryContract.js';
import { analyzeResultFacts, buildResultAnalysisText } from '../src/resultAnalyst.js';
import { assertSemanticVersion, bindMetricSemantics, attachGovernedMetrics, executableAtomicDefinition, governedSemanticPolicy, scanGovernedMetricDimensions } from '../src/metricSemantics.js';
import { validateLocalIndicator } from '../src/localIndicatorValidation.js';
import { validateAnalysisEvidence } from '../src/analysisEvidence.js';
import { validateAnalysisResult } from '../src/analysisContract.js';
import { validateAnalysisOutputsAsync } from '../src/analysisArtifact.js';
import { AnalysisEvidenceRun } from '../src/analysisEvidenceRun.js';
import { UserMemoryDistiller } from '../src/userMemoryDistiller.js';
import { checkNumericConsistency } from '../src/reflection.js';

const fields = [
  { fieldName: 'day', displayName: '日期', role: 'TIME', semanticType: 'DATE', dataType: 'date', aggregator: 'NONE' },
  { fieldName: 'region', displayName: '区域', role: 'DIMENSION', semanticType: 'STRING' },
  { fieldName: 'amount', displayName: '销售额', role: 'METRIC', semanticType: 'NUMBER', aggregator: 'SUM' },
  { fieldName: 'margin', displayName: '毛利率', role: 'METRIC', semanticType: 'NUMBER', aggregator: 'AVG' },
];
const dataset = { id: 1, datasourceId: 1, primaryTable: 'sales', schemaName: 'main' };

test('user filters AND every permission policy even when dimension aliases map to the same field', () => {
  const plan = new SemanticCompiler().compileDatasetQuery({ dataset, metrics: ['amount'],
    filters: [{ field: 'region', operator: '=', value: 'east' }] });
  const bound = new SemanticCompiler().bindDatasetPermissions(plan, { rowPolicies: [
    { dimension: 'businessRegion', operator: 'IN', values: ['east', 'west'] },
    { dimension: 'businessRegion', operator: '!=', values: ['west'] },
  ] }, { businessRegion: 'region' });
  assert.equal(bound.filters.length, 3);
  assert.equal(bound.filters[0].value, 'east');
  assert.deepEqual(bound.filters[1].value, ['east', 'west']);
});

test('column policies follow source fields and derived lineage instead of output aliases', () => {
  const secured = applyColumnPolicies([
    { bizName: 'renamed', sourceField: 'amount' },
    { bizName: 'derived', sourceFields: ['amount', 'cost'] },
    { bizName: 'visible' },
  ], [{ renamed: 10, derived: 5, visible: 2 }], [{ columnName: 'amount', action: 'HIDE' }]);
  assert.deepEqual(secured.rows, [{ visible: 2 }]);
  assert.deepEqual(secured.columns.map(column => column.bizName), ['visible']);
});

test('datetime date-only end includes the complete final day', () => {
  const { dataset: ds, fields: metadata } = dialectDataset('MYSQL', 'main');
  metadata[0].dataType = 'datetime';
  const compiled = buildDatasetQuery(ds, metadata, { metrics: ['amount'],
    dateRange: { field: 'day', startDate: '2026-10-01', endDate: '2026-10-31' } });
  const db = new DatabaseSync(':memory:');
  try {
    db.exec("CREATE TABLE sales(day TEXT, amount REAL); INSERT INTO sales VALUES('2026-10-01 12:00:00',10),('2026-10-31 23:59:59',90),('2026-11-01 00:00:00',1000)");
    assert.equal(db.prepare(compiled.sql).get(...compiled.values).amount, 100);
    assert.ok(compiled.values.includes('2026-11-01'));
  } finally { db.close(); }
});

test('composition with TopN computes the complete denominator before the final slice', () => {
  const compiled = new QueryContractCompiler().compile({ question: '上个月各区域销售额占比排名前2',
    sourceType: 'BUSINESS_DATASET', dataset, datasetFields: fields, scope: { isAdmin: true },
    now: new Date('2026-11-27T00:00:00Z'), draft: {
      conditions: [{ id: 'm', kind: 'METRIC', sourceText: '销售额', status: 'RESOLVED' },
        { id: 'd', kind: 'DIMENSION', sourceText: '区域', status: 'RESOLVED' },
        { id: 't', kind: 'TIME', sourceText: '上个月', status: 'RESOLVED' },
        { id: 'c', kind: 'CALCULATION', sourceText: '占比', status: 'RESOLVED' },
        { id: 'n', kind: 'LIMIT', sourceText: '排名前2', status: 'RESOLVED' }],
      metricFields: [{ field: 'amount', sourceText: '销售额', conditionIds: ['m'] }],
      dimensionFields: [{ field: 'region', sourceText: '区域', conditionIds: ['d'] }],
      analysisGoals: [{ type: 'COMPOSITION', measure: 'amount', groupBy: ['region'], outputField: 'share', conditionIds: ['c'] }],
      timeWindows: [{ sourceText: '上个月', startDate: '2026-10-01', endDate: '2026-10-31', conditionIds: ['t'] }],
    } });
  assert.equal(compiled.valid, true, JSON.stringify(compiled.issues));
  assert.ok(compiled.contract.limit >= 5000);
  assert.equal(compiled.contract.limitPolicy.requiresCompleteRows, true);
  const derived = applyDerivedMetrics({ columns: [{ bizName: 'region', showType: 'CATEGORY' }, { bizName: 'amount', showType: 'NUMBER' }],
    rows: [{ region: 'C', amount: 10 }, { region: 'B', amount: 30 }, { region: 'A', amount: 60 }],
    definitions: compiled.contract.derivedMetrics });
  const contract = buildQueryContract({ metrics: ['amount'], limit: compiled.contract.limit,
    limitPolicy: compiled.contract.limitPolicy });
  const output = stabilizeQueryResult({ ...derived, contract, question: '排名前2' });
  assert.deepEqual(output.rows.map(row => row.share), [0.6, 0.3]);
});

test('aggregation changes are rejected and semantic edits invalidate old contracts', () => {
  const issues = [];
  const binding = bindMetricSemantics({ dataset, fields, metrics: [{ field: 'margin', aggregator: 'SUM' }], issues });
  assert.equal(issues[0].code, 'METRIC_AGGREGATION_CONFLICT');
  assert.doesNotThrow(() => assertSemanticVersion(binding, dataset, fields));
  assert.throws(() => assertSemanticVersion(binding, dataset, fields.map(field => ({ ...field, description: 'changed' }))),
    { code: 'SEMANTIC_VERSION_CHANGED' });
  const text = buildResultAnalysisText(analyzeResultFacts({ columns: [{ bizName: 'price', name: '平均售价', showType: 'NUMBER', aggregation: 'AVG' }],
    rows: [{ price: 10 }, { price: 30 }] }));
  assert.doesNotMatch(text, /合计/);
});

test('governed catalog definitions attach stable ids, override prompt defaults and enforce fixed filters', () => {
  const indicator = { id: 'local:sales', name: '业绩', bizName: 'performance', raw: { semanticDefinition: {
    schemaVersion: 1, datasetId: 1, grain: ['region'], timeField: 'day', allowedDimensions: ['region'],
    metrics: [{ field: 'amount', aggregator: 'SUM', unit: '元' }],
    fixedFilters: [{ field: 'region', operator: '=', value: 'east' }],
  } } };
  assert.doesNotThrow(() => validateLocalIndicator(indicator));
  const metadata = attachGovernedMetrics([indicator], dataset, fields);
  assert.equal(metadata[2].governedMetric.id, 'local:sales');
  const theme = governedSemanticPolicy({ semanticPolicy: {} }, [indicator], dataset, fields);
  assert.equal(theme.semanticPolicy.metrics[0].target.field, 'amount');
  assert.equal(theme.semanticPolicy.filters[0].value, 'east');
  assert.deepEqual(scanGovernedMetricDimensions([indicator], dataset, fields, '按业绩分析'), [{
    indicatorId: 'local:sales', metric: '业绩', metricField: 'amount', aggregator: 'SUM',
    dimensions: [{ field: 'region', name: '区域', role: 'DIMENSION', semanticType: 'STRING' }],
  }]);
  assert.throws(() => validateLocalIndicator({ ...indicator, raw: { semanticDefinition: { datasetId: 1 } } }), /schemaVersion=1/);
});

test('invalid, incomplete and derived metric links are never exposed as executable governed metrics', () => {
  const indicator = { id: 'local:sales', name: '业绩', raw: { semanticDefinition: {
    schemaVersion: 1, datasetId: 1, grain: ['missing_key'], timeField: 'day', allowedDimensions: [], metrics: [{ field: 'amount', aggregator: 'SUM' }],
  } } };
  assert.equal(executableAtomicDefinition(indicator, dataset, fields).eligible, false);
  assert.equal(attachGovernedMetrics([indicator], dataset, fields)[2].governedMetric, undefined);
  assert.deepEqual(governedSemanticPolicy({ semanticPolicy: {} }, [indicator], dataset, fields).semanticPolicy.metrics, []);
  const unsupportedVersion = { ...indicator, raw: { semanticDefinition: {
    ...indicator.raw.semanticDefinition, schemaVersion: 0, grain: ['region'],
  } } };
  assert.equal(executableAtomicDefinition(unsupportedVersion, dataset, fields).reason, 'UNSUPPORTED_DEFINITION_VERSION');
});

test('conflicting governed metric aliases are rejected instead of selecting the first field', () => {
  const first = { id: 'local:one', name: '业绩',
    raw: { semanticDefinition: { schemaVersion: 1, datasetId: 1, grain: ['region'], timeField: 'day', allowedDimensions: ['region'], metrics: [{ field: 'amount', aggregator: 'SUM' }] } } };
  const second = { id: 'local:two', name: '业绩别名',
    raw: { semanticDefinition: { schemaVersion: 1, datasetId: 1, grain: ['region'], timeField: 'day', allowedDimensions: ['region'], aliases: ['业绩'], metrics: [{ field: 'margin', aggregator: 'AVG' }] } } };
  assert.throws(() => governedSemanticPolicy({ semanticPolicy: {} }, [first, second], dataset, fields), { code: 'GOVERNED_METRIC_ALIAS_CONFLICT' });
});

const source = { id: 'q1', artifactType: 'QUERY_RESULT', sessionId: 7,
  metadata: { dataHash: 'hash1', semanticBinding: { dataset: { version: 'v1' } } },
  payload: { data: { columns: [{ bizName: 'region' }, { bizName: 'amount', showType: 'NUMBER', additive: true }],
    rows: [{ region: 'east', amount: 60 }, { region: 'west', amount: 40 }] } } };
function report() {
  const expr = { op: 'SOURCE', artifactId: 'q1', dataHash: 'hash1', field: 'amount', aggregation: 'SUM' };
  return { kind: 'REPORT', totals: { current: 100 }, rows: [{ key: 'all', current: 100 }],
    bindings: [{ target: 'totals.current', expression: expr }, { target: 'rows.0.current', expression: expr }],
    executiveSummary: '市场扩大导致销售增长999元', findings: [{ title: '市场扩大', statement: '因果已成立',
      status: 'SUPPORTED', confidence: 'HIGH', evidenceRefs: ['row:all'] }] };
}

test('reports reconcile to source values, reject fabricated values and stale hashes', () => {
  const payload = report();
  const normalized = validateAnalysisResult(payload, { requireReport: true }).normalized;
  assert.equal(validateAnalysisEvidence(payload, normalized, [source]).valid, true);
  normalized.rows[0].current = 999;
  assert.equal(validateAnalysisEvidence(payload, normalized, [source]).valid, false);
  payload.bindings[0].expression.dataHash = 'stale';
  assert.equal(validateAnalysisEvidence(payload, normalized, [source]).valid, false);
  assert.equal(validateAnalysisEvidence(report(), normalized, []).valid, false);
});

test('publication converts unsupported causal prose into verified data observations', async () => {
  const payload = report();
  const result = await validateAnalysisOutputsAsync({ workspace: { getArtifactAsync: async () => ({ payload: { content: JSON.stringify(payload) } }) },
    outputs: [{ fileName: 'analysis.json', artifactId: 'report1' }], requireReport: true,
    requireSourceEvidence: true, sourceArtifacts: [source] });
  assert.equal(result.valid, true);
  assert.doesNotMatch(result.report, /因果已成立|增长999/);
  assert.match(result.report, /100/);
});

test('supplemental queries require an executed parent, purpose and a bounded budget', () => {
  const run = new AnalysisEvidenceRun({ maxQueries: 2 });
  run.admit({ id: 'first' });
  assert.throws(() => run.admit({ id: 'second', evidencePurpose: '诊断', parentContractId: 'first' }), /已执行/);
  run.record({ contractId: 'first', queryArtifactId: 'q1', dataHash: 'hash1' });
  run.admit({ id: 'second', evidencePurpose: '诊断', parentContractId: 'first' });
  assert.throws(() => run.admit({ id: 'third' }), { code: 'ANALYSIS_QUERY_BUDGET' });
  assert.equal(run.manifest().snapshots[0].artifactId, 'q1');
});

test('distilled business rules need confirmation while explicit preferences remain usable', async () => {
  const saved = [];
  const response = { output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: JSON.stringify([
    { kind: 'CALIBER', content: '业绩默认使用未税销售额', confidence: 0.95 },
    { kind: 'PREFERENCE', content: '默认展示柱状图', confidence: 0.95 },
  ]) }] }] };
  const distiller = new UserMemoryDistiller({ store: { createNoteAsync: async note => { saved.push(note); return note; } } });
  await distiller.extractNotes({ harness: { chat: async () => response }, userId: 1, themeId: 1,
    question: '上个月业绩是多少', answer: '已查询' });
  assert.equal(saved[0].state, 'REVIEW_REQUIRED');
  assert.equal(saved[1].state, 'PENDING');
});

test('numeric reflection rejects ninefold errors and sign reversal', () => {
  const result = { columns: [{ bizName: 'amount' }], rows: [{ amount: 1000 }] };
  assert.equal(checkNumericConsistency({ answer: '销售额9000元', result }).pass, false);
  assert.equal(checkNumericConsistency({ answer: '销售额-1000元', result }).pass, false);
  assert.equal(checkNumericConsistency({ answer: '销售额1000元', result }).pass, true);
});

test('composition denominators and final TopN stay inside each comparison period', () => {
  const definitions = normalizeDerivedMetrics([{ type: 'SHARE_OF_TOTAL', metric: 'amount', outputField: 'share' }], field => field);
  const columns = [{ bizName: '__period' }, { bizName: 'region' }, { bizName: 'amount', showType: 'NUMBER' }];
  const derived = applyDerivedMetrics({ columns, definitions, rows: [
    { __period: 'previous', region: 'A', amount: 60 }, { __period: 'previous', region: 'B', amount: 40 },
    { __period: 'current', region: 'A', amount: 30 }, { __period: 'current', region: 'B', amount: 10 },
  ] });
  assert.deepEqual(derived.rows.map(row => row.share), [0.6, 0.4, 0.75, 0.25]);
  const result = stabilizeQueryResult({ ...derived, question: '前1',
    contract: buildQueryContract({ metrics: ['amount'], limitPolicy: { finalLimit: 1 } }) });
  assert.equal(result.rows.length, 2);
  assert.deepEqual(result.rows.map(row => row.region), ['A', 'A']);
});

test('strict themes reject ungoverned metrics and fingerprint ignores capture timestamps', () => {
  const result = new QueryContractCompiler().compile({ question: '销售额', sourceType: 'BUSINESS_DATASET', dataset, datasetFields: fields,
    theme: { semanticPolicy: { policies: { requireGovernedMetrics: true } } },
    draft: { conditions: [{ id: 'm', sourceText: '销售额', kind: 'METRIC', status: 'RESOLVED' }],
      metricFields: [{ field: 'amount', sourceText: '销售额', conditionIds: ['m'] }] } });
  assert.equal(result.valid, false);
  assert.ok(result.issues.some(issue => issue.code === 'GOVERNED_METRIC_REQUIRED'));
  const contract = time => buildQueryContract({ metrics: ['amount'], semanticBinding: { dataset: { version: 'v1' }, capturedAt: time } });
  assert.equal(queryFingerprint(contract('first')), queryFingerprint(contract('second')));
});
