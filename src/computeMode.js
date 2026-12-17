export const COMPUTE_MODES = Object.freeze({
  FAST: 'fast',
  AUTO: 'auto',
  DEEP: 'deep',
});

export function normalizeComputeMode(value, fallback = COMPUTE_MODES.AUTO) {
  const normalized = String(value ?? '').trim().toLowerCase();
  return Object.values(COMPUTE_MODES).includes(normalized) ? normalized : fallback;
}

export class ComputeModeRouter {
  constructor({ codexHarness = null, defaultMode = COMPUTE_MODES.AUTO } = {}) {
    this.codexHarness = codexHarness;
    this.defaultMode = normalizeComputeMode(defaultMode);
  }

  codexAvailable(harness = this.codexHarness) {
    return Boolean(harness?.isAvailable?.());
  }

  select({ requestedMode, codexHarness = this.codexHarness, platformHarness = null, bypassReason = '' }) {
    // Keep accepting the legacy fields for API compatibility. Every data turn
    // is planned by Codex; platform directives and presentation-only actions
    // are handled before this router is called.
    normalizeComputeMode(requestedMode, this.defaultMode);
    if (bypassReason) {
      return {
        requested: COMPUTE_MODES.AUTO,
        resolved: COMPUTE_MODES.FAST,
        reason: String(bypassReason),
        harness: platformHarness,
      };
    }
    if (!this.codexAvailable(codexHarness)) {
      throw Object.assign(new Error('Codex Runtime 当前不可用，无法规划本轮问数。请检查智能体模型配置和 Runtime 状态后重试。'), {
        code: 'CODEX_RUNTIME_UNAVAILABLE',
        statusCode: 503,
      });
    }
    return {
      requested: COMPUTE_MODES.AUTO,
      resolved: COMPUTE_MODES.DEEP,
      reason: 'codex_default_runtime',
      harness: codexHarness,
    };
  }
}

