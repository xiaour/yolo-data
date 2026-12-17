import assert from 'node:assert/strict';
import test from 'node:test';

import { ComputeModeRouter, normalizeComputeMode } from '../src/computeMode.js';

const fastHarness = { mode: 'fast-runtime' };
const codexHarness = { mode: 'codex', isAvailable: () => true };

test('compute mode normalization defaults to auto', () => {
  assert.equal(normalizeComputeMode('FAST'), 'fast');
  assert.equal(normalizeComputeMode('unknown'), 'auto');
});

test('every data question is routed through Codex Runtime', () => {
  const router = new ComputeModeRouter({ codexHarness });
  const decision = router.select({
    requestedMode: 'auto',
    fastHarness,
    question: '与去年同期相比，哪些客户下降比较多，有什么机会点？',
    analysisRequest: { taskKind: 'ANALYSIS' },
    analysisMode: { mode: 'ATTRIBUTION' },
    conversationContext: { mode: 'NEW_TOPIC' },
  });
  assert.equal(decision.resolved, 'deep');
  assert.equal(decision.harness, codexHarness);
});

test('simple metric queries also use Codex Runtime planning', () => {
  const router = new ComputeModeRouter({ codexHarness });
  const decision = router.select({
    requestedMode: 'auto',
    fastHarness,
    question: '上个月销售额是多少',
    analysisRequest: { taskKind: 'QUERY' },
    analysisMode: { mode: 'METRIC_QUERY' },
    conversationContext: { mode: 'NEW_TOPIC' },
  });
  assert.equal(decision.resolved, 'deep');
  assert.equal(decision.reason, 'codex_default_runtime');
  assert.equal(decision.harness, codexHarness);
});

test('legacy client mode cannot bypass Codex Runtime', () => {
  const deepRequest = new ComputeModeRouter({ codexHarness }).select({
    requestedMode: 'fast', fastHarness, question: '销售额是多少',
  });
  const fastRequest = new ComputeModeRouter({ codexHarness }).select({
    requestedMode: 'fast',
    fastHarness,
    question: '分析销售额下降原因和机会点',
    analysisRequest: { taskKind: 'ANALYSIS' },
  });
  assert.equal(deepRequest.requested, 'auto');
  assert.equal(deepRequest.resolved, 'deep');
  assert.equal(fastRequest.requested, 'auto');
  assert.equal(fastRequest.resolved, 'deep');
});

test('Codex unavailability fails explicitly instead of silently falling back', () => {
  const router = new ComputeModeRouter({ codexHarness: { isAvailable: () => false } });
  assert.throws(() => router.select({ fastHarness, question: '销售额是多少' }), (error) => (
    error.code === 'CODEX_RUNTIME_UNAVAILABLE' && error.statusCode === 503
  ));
});

test('platform-only instructions and presentation actions may bypass Runtime planning', () => {
  const router = new ComputeModeRouter({ codexHarness: { isAvailable: () => false } });
  for (const bypassReason of ['platform_session_instruction', 'platform_presentation_only']) {
    const decision = router.select({ fastHarness, bypassReason });
    assert.equal(decision.resolved, 'fast');
    assert.equal(decision.reason, bypassReason);
  }
});

