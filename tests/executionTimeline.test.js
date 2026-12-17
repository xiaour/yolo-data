import assert from 'node:assert/strict';
import test from 'node:test';

import { buildExecutionTimeline } from '../src/executionTimeline.js';

test('fixed workflow is collapsed into business-readable display categories', () => {
  const timeline = buildExecutionTimeline({
    workflow: {
      stages: [
        { code: 'INTENT', status: 'SUCCESS', summary: '已识别问题', durationMs: 4 },
        { code: 'SEMANTIC_RESOLVE', status: 'SUCCESS', summary: '已解析口径', durationMs: 6 },
        { code: 'EXECUTE', status: 'SUCCESS', summary: '返回 12 行', durationMs: 10 },
      ],
    },
  });
  assert.deepEqual(timeline.map((item) => item.title), ['理解问题', '执行计算']);
  assert.equal(timeline[0].durationMs, 10);
});

test('Codex timeline uses dynamic plan and tool events without private content', () => {
  const timeline = buildExecutionTimeline({
    codexEvents: [{
      type: 'codex_plan_updated', timestamp: '2026-11-05T00:00:00.000Z',
      steps: [{ id: '1', status: 'running', title: '对比去年同期客户表现' }],
      privateReasoning: '不应暴露',
    }],
    processSteps: [{
      id: 'step-1', stageCode: 'EXECUTE', status: 'success',
      title: '执行客户聚合查询', detail: '返回 20 行',
    }],
  });
  assert.deepEqual(timeline.map((item) => item.title), [
    '对比去年同期客户表现', '执行客户聚合查询',
  ]);
  assert.doesNotMatch(JSON.stringify(timeline), /不应暴露/);
});

test('Codex timeline keeps completed plan and tool events in observed sequence and hides future pending steps', () => {
  const timeline = buildExecutionTimeline({
    codexEvents: [
      { type: 'codex_plan_updated', seq: 1, timestamp: '2026-12-01T00:00:00Z', steps: [
        { id: '1', status: 'in_progress', title: '确认销售指标' },
        { id: '2', status: 'pending', title: '汇总结果' },
      ] },
      { type: 'codex_plan_updated', seq: 5, timestamp: '2026-12-01T00:00:05Z', steps: [
        { id: '1', status: 'completed', title: '确认销售指标' },
        { id: '2', status: 'in_progress', title: '汇总结果' },
      ] },
      { type: 'codex_turn_completed', seq: 9, status: 'completed' },
    ],
    processSteps: [
      { id: 'tool-1', sequence: 3, stageCode: 'EXECUTE', status: 'success', title: '读取销售明细' },
      { id: 'tool-2', sequence: 7, stageCode: 'EXECUTE', status: 'success', title: '执行销售额汇总' },
    ],
  });

  assert.deepEqual(timeline.map(item => item.title), [
    '确认销售指标', '读取销售明细', '汇总结果', '执行销售额汇总',
  ]);
  assert.ok(timeline.every(item => item.status === 'done'));
  assert.deepEqual(timeline.map(item => item.sequence), [1, 3, 5.001, 7]);
});
