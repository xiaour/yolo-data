import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createAgentApplication } from './fixtures/agentDataset.js';
import { createAgentWorkspaceToolHandlers } from '../src/agentWorkspaceToolHandlers.js';
import { validateAnalysisOutputsAsync } from '../src/analysisArtifact.js';
import { withSkillServer } from './fixtures/skillServer.js';

async function applicationFixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'yolo-governed-agent-'));
  const app = await createAgentApplication({ projectRoot: process.cwd(),
    dbPath: path.join(directory, 'test.db'), datasourceSecretKeyPath: path.join(directory, '.key'),
    deepseek: { apiKey: '', model: 'test', maxToolRounds: 5 },
    bootstrapDatasource: { enabled: false }, userMemory: { maintenanceIntervalMs: 0 } });
  t.after(async () => {
    app.memoryMaintenance?.stop(); await app.businessDatasets.close(); await app.database.closeAsync();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  await app.init();
  const user = app.database.getUserByUsername('east_manager');
  const theme = app.database.listThemes().find(item => item.name === '经营总览');
  const indicator = await app.database.localIndicators.save({ name: '营业额',
    raw: { semanticDefinition: { schemaVersion: 1, datasetId: app.testDataset.id, grain: ['date', 'region', 'channel'],
      timeField: 'date', allowedDimensions: ['region', 'channel'], metrics: [{ field: 'sales_amount', aggregator: 'SUM', unit: '元' }],
      fixedFilters: [{ field: 'channel', operator: '=', value: '线上' }] } } });
  return { app, user, theme, indicator };
}

test('governed metric identity and mandatory scope survive Agent SQL, snapshot and export', async t => {
  const { app, user, theme, indicator } = await applicationFixture(t);
  let compiled;
  app.agent.harnessFactory = { forTheme: () => ({ mode: 'test', model: 'test', capabilities: {},
    run: async ({ executeTool }) => {
      const definition = await executeTool('get_business_dataset_definition', { datasetId: app.testDataset.id });
      assert.deepEqual(definition.governedMetricDimensions[0].dimensions.map(item => item.field), ['region', 'channel']);
      compiled = await executeTool('compile_query_contract', { sourceType: 'BUSINESS_DATASET', datasetId: app.testDataset.id,
        conditions: [{ id: 'm', sourceText: '营业额', kind: 'METRIC', status: 'RESOLVED' }],
        // The governed policy supplies the exact field and aggregation.
        metricFields: [{ field: 'order_count', sourceText: '营业额', aggregator: 'SUM', conditionIds: ['m'] }],
        dimensionFields: [], filterFields: [] });
      assert.equal(compiled.valid, true, JSON.stringify(compiled.issues));
      assert.deepEqual(compiled.normalized.metrics, ['sales_amount'], 'the registered indicator must override a model-proposed neighboring field');
      await executeTool('execute_query_contract', { contractId: compiled.contractId });
      return { content: 'untrusted model text', trace: [] };
    } }) };
  const answer = await app.agent.answer({ userId: user.id, themeId: theme.id, question: '营业额' });
  const reference = answer.semanticParse.queryContract.semanticBinding.metrics[0];
  assert.equal(reference.status, 'GOVERNED');
  assert.equal(reference.governedMetric.id, indicator.id);
  assert.equal(answer.data.rows[0].sales_amount, 721); // east + online, not both channels
  const snapshot = await app.workspace.getArtifactAsync({ artifactId: answer.executionResults[0].artifactId, userId: user.id });
  assert.equal(snapshot.metadata.semanticBinding.metrics[0].governedMetric.id, indicator.id);
  const exported = await app.workspace.exportArtifactAsync({ artifactId: snapshot.id, userId: user.id, format: 'json' });
  assert.ok(exported.content);
  assert.ok(app.testStatements.some(statement => statement.values.flat(Infinity).includes('线上')));
});

test('editing the governed formula after compilation prevents stale execution', async t => {
  const { app, user, theme, indicator } = await applicationFixture(t);
  let blocked = false;
  app.agent.harnessFactory = { forTheme: () => ({ mode: 'test', model: 'test', capabilities: {},
    run: async ({ executeTool }) => {
      await executeTool('get_business_dataset_definition', { datasetId: app.testDataset.id });
      const result = await executeTool('compile_query_contract', { sourceType: 'BUSINESS_DATASET', datasetId: app.testDataset.id,
        conditions: [{ id: 'm', sourceText: '营业额', kind: 'METRIC', status: 'RESOLVED' }], metricFields: [] });
      assert.equal(result.valid, true, JSON.stringify(result.issues));
      await app.database.localIndicators.save({ ...indicator, raw: { ...indicator.raw, semanticDefinition: {
        ...indicator.raw.semanticDefinition, fixedFilters: [{ field: 'channel', operator: '=', value: '门店' }],
      } } }, indicator.id);
      await assert.rejects(executeTool('execute_query_contract', { contractId: result.contractId }),
        error => error.code === 'SEMANTIC_VERSION_CHANGED');
      blocked = true;
      return { content: '业务定义已经变更，请重新发起。', trace: [] };
    } }) };
  await app.agent.answer({ userId: user.id, themeId: theme.id, question: '营业额' });
  assert.equal(blocked, true);
  assert.equal(app.testStatements.length, 0);
});

test('question planning may group by multiple dimensions from the governed metric allowlist', async t => {
  const { app, user, theme } = await applicationFixture(t);
  let compiled;
  app.agent.harnessFactory = { forTheme: () => ({ mode: 'test', model: 'test', capabilities: {},
    run: async ({ executeTool }) => {
      await executeTool('get_business_dataset_definition', { datasetId: app.testDataset.id });
      compiled = await executeTool('compile_query_contract', { sourceType: 'BUSINESS_DATASET', datasetId: app.testDataset.id,
        conditions: [
          { id: 'm', sourceText: '营业额', kind: 'METRIC', status: 'RESOLVED' },
          { id: 'd-region', sourceText: '区域', kind: 'DIMENSION', status: 'RESOLVED' },
          { id: 'd-channel', sourceText: '渠道', kind: 'DIMENSION', status: 'RESOLVED' },
        ], metricFields: [],
        dimensionFields: [
          { field: 'region', sourceText: '区域', conditionIds: ['d-region'] },
          { field: 'channel', sourceText: '渠道', conditionIds: ['d-channel'] },
        ], filterFields: [] });
      assert.equal(compiled.valid, true, JSON.stringify(compiled.issues));
      assert.deepEqual(compiled.normalized.dimensions, ['region', 'channel']);
      await executeTool('execute_query_contract', { contractId: compiled.contractId });
      return { content: '', trace: [] };
    } }) };
  await app.agent.answer({ userId: user.id, themeId: theme.id, question: '按区域和渠道拆分营业额' });
  assert.deepEqual(compiled.normalized.dimensions, ['region', 'channel']);
});

test('query contract gate rejects a dimension outside the governed metric allowlist', async t => {
  const { app, user, theme, indicator } = await applicationFixture(t);
  await app.database.localIndicators.save({ ...indicator, raw: { ...indicator.raw, semanticDefinition: {
    ...indicator.raw.semanticDefinition, allowedDimensions: ['date', 'region'],
  } } }, indicator.id);
  let compiled;
  app.agent.harnessFactory = { forTheme: () => ({ mode: 'test', model: 'test', capabilities: {},
    run: async ({ executeTool }) => {
      await executeTool('get_business_dataset_definition', { datasetId: app.testDataset.id });
      compiled = await executeTool('compile_query_contract', { sourceType: 'BUSINESS_DATASET', datasetId: app.testDataset.id,
        conditions: [
          { id: 'm', sourceText: '营业额', kind: 'METRIC', status: 'RESOLVED' },
          { id: 'd', sourceText: '渠道', kind: 'DIMENSION', status: 'RESOLVED' },
        ], metricFields: [], dimensionFields: [{ field: 'channel', sourceText: '渠道', conditionIds: ['d'] }], filterFields: [] });
      assert.equal(compiled.valid, false);
      assert.ok(compiled.issues.some(issue => issue.code === 'METRIC_DIMENSION_CONFLICT'));
      return { content: '需要确认允许的分析维度。', trace: [] };
    } }) };
  await app.agent.answer({ userId: user.id, themeId: theme.id, question: '按渠道拆分营业额' });
  assert.ok(compiled.issues.some(issue => issue.code === 'METRIC_DIMENSION_CONFLICT'));
});

test('a fabricated generated report is quarantined and cannot be downloaded', async t => {
  const { app, user, theme } = await applicationFixture(t);
  const session = app.agent.createSession({ userId: user.id, themeId: theme.id });
  const workspace = app.workspace.ensureForSession({ userId: user.id, sessionId: session.id, themeId: theme.id });
  const source = app.workspace.createResultArtifact({ workspaceId: workspace.id, userId: user.id, sessionId: session.id,
    answer: { question: 'sales', dataHash: 'trusted', data: { columns: [{ bizName: 'amount', showType: 'NUMBER' }], rows: [{ amount: 100 }] } } });
  let generatedId;
  const tools = createAgentWorkspaceToolHandlers({ workspace, workspaceService: app.workspace, user, session,
    resolvedQuestion: '营业额分析报告', requireAnalysisReport: true, getEvidenceArtifactIds: () => [source.id],
    generatedWorkspaceArtifactIds: [], generatedCodeArtifacts: [], getLastBusinessDataset: () => null,
    getLastIndicator: () => null, buildArtifactTitle: () => 'report', emit: () => {}, validateAnalysisOutputsAsync,
    codeExecution: { run: async () => {
      const file = await app.workspace.createFileArtifactAsync({ workspaceId: workspace.id, userId: user.id,
        sessionId: session.id, publicationState: 'PENDING', title: 'analysis.json', format: 'json', content: JSON.stringify({
          kind: 'REPORT', rows: [{ key: 'all', current: 999 }], totals: { current: 999 },
          executiveSummary: 'invented', findings: [{ title: 'invented', statement: 'invented', status: 'SUPPORTED', evidenceRefs: ['row:all'] }],
        }) });
      generatedId = file.id;
      // Pending artifacts cannot be fetched even before validation completes.
      await assert.rejects(app.workspace.getArtifactAsync({ artifactId: file.id, userId: user.id }), /not found/);
      return { success: true, runId: 'r1', outputs: [{ artifactId: file.id, fileName: 'analysis.json' }] };
    } } });
  await assert.rejects(tools.executeAnalysisCode({ inputArtifactIds: [source.id], code: 'print(1)' }), { code: 'REPORT_EVIDENCE_INVALID' });
  await assert.rejects(app.workspace.exportArtifactAsync({ artifactId: generatedId, userId: user.id, format: 'json' }), /not found/);
  assert.ok(!(await app.workspace.listArtifactsAsync({ workspaceId: workspace.id, userId: user.id })).some(item => item.id === generatedId));
});

test('business memory stays inactive until its owner explicitly confirms it through the API', async () => {
  await withSkillServer(async ({ application, login, request }) => {
    const user = application.database.getUserByUsername('east_manager');
    const cookie = await login('east_manager');
    const note = await application.userMemories.createNoteAsync({ userId: user.id, themeId: 1,
      content: '销售额默认采用含税口径', kind: 'CALIBER', source: 'DISTILLED', state: 'REVIEW_REQUIRED' });
    const before = await application.userMemoryDistiller.consolidate({ userId: user.id, themeId: 1 });
    assert.equal(before.changed, false);
    const approved = await request('/api/memories/notes/' + note.id, { cookie, method: 'PATCH', body: { state: 'PENDING' } });
    assert.equal(approved.response.status, 200);
    assert.equal(approved.data.source, 'MANUAL');
    const after = await application.userMemoryDistiller.consolidate({ userId: user.id, themeId: 1 });
    assert.equal(after.changed, true);
    assert.equal(after.merged, 1);
  });
});

test('analysis can append a purposeful query and publish a report bound to its evidence set', async t => {
  const { app, user, theme } = await applicationFixture(t);
  let second;
  app.codeExecution.run = async ({ workspaceId, sessionId, inputArtifactIds }) => {
    assert.equal(inputArtifactIds.length, 2);
    const input = await app.workspace.getArtifactAsync({ artifactId: second.workspaceArtifactId, userId: user.id });
    const amount = input.payload.data.rows[0].sales_amount;
    const expression = { op: 'SOURCE', artifactId: input.id, dataHash: input.metadata.dataHash,
      field: 'sales_amount', aggregation: 'VALUE' };
    const output = await app.workspace.createFileArtifactAsync({ workspaceId, sessionId, userId: user.id,
      title: 'analysis.json', format: 'json', publicationState: 'PENDING', content: JSON.stringify({ kind: 'REPORT',
        totals: { current: amount }, rows: [{ key: 'all', current: amount }],
        bindings: [{ target: 'totals.current', expression }, { target: 'rows.0.current', expression }],
        executiveSummary: 'ignore this unverified summary', findings: [{ title: '观察', statement: '模型解释', status: 'SUPPORTED', evidenceRefs: ['row:all'] }],
      }) });
    return { success: true, runId: 'report', outputs: [{ fileName: 'analysis.json', artifactId: output.id }] };
  };
  app.agent.harnessFactory = { forTheme: () => ({ mode: 'test', model: 'test', capabilities: {},
    run: async ({ executeTool }) => {
      await executeTool('get_business_dataset_definition', { datasetId: app.testDataset.id });
      const draft = { sourceType: 'BUSINESS_DATASET', datasetId: app.testDataset.id,
        conditions: [{ id: 'm', kind: 'METRIC', sourceText: '营业额', status: 'RESOLVED' },
          { id: 'r', kind: 'RESULT_ACTION', sourceText: '分析报告', status: 'RESOLVED' }], metricFields: [] };
      const firstPlan = await executeTool('compile_query_contract', { ...draft, limit: 200 });
      assert.equal(firstPlan.valid, true, JSON.stringify(firstPlan.issues));
      const first = await executeTool('execute_query_contract', { contractId: firstPlan.contractId });
      const secondPlan = await executeTool('compile_query_contract', { ...draft, limit: 400,
        parentContractId: firstPlan.contractId, evidencePurpose: '扩大取证上限确认结果完整性' });
      assert.equal(secondPlan.valid, true, JSON.stringify(secondPlan.issues));
      second = await executeTool('execute_query_contract', { contractId: secondPlan.contractId });
      await executeTool('execute_analysis_code', { inputArtifactIds: [first.workspaceArtifactId, second.workspaceArtifactId], code: 'print(1)' });
      return { content: 'unverified', trace: [] };
    } }) };
  const answer = await app.agent.answer({ userId: user.id, themeId: theme.id, question: '营业额分析报告' });
  assert.equal(answer.analysisRun.plans.length, 2);
  assert.equal(answer.analysisRun.snapshots.length, 2);
  assert.equal(answer.analysisRun.consistency, 'READ_AT_DIFFERENT_TIMES');
  assert.ok(answer.analysisReport);
  assert.doesNotMatch(answer.message, /ignore this|unverified/);
});
