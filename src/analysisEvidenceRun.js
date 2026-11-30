import crypto from 'node:crypto';

export class AnalysisEvidenceRun {
  constructor({ maxQueries = 6, contextVersion = null } = {}) {
    this.id = crypto.randomUUID();
    this.maxQueries = maxQueries;
    this.contextVersion = contextVersion;
    this.plans = new Map();
    this.snapshots = [];
  }

  admit(contract) {
    if (this.plans.has(contract.id)) return;
    if (this.plans.size >= this.maxQueries) throw Object.assign(new Error('分析补充取证已达到本轮上限'), { code: 'ANALYSIS_QUERY_BUDGET' });
    if (this.plans.size && (!contract.evidencePurpose || !this.snapshots.some(item => item.contractId === contract.parentContractId))) {
      throw Object.assign(new Error('补充查询必须提供 evidencePurpose，并以 parentContractId 引用本轮已执行的查询契约'), { code: 'ANALYSIS_QUERY_PURPOSE_REQUIRED' });
    }
    this.plans.set(contract.id, { id: contract.id, purpose: contract.evidencePurpose || '初始取证',
      parentContractId: contract.parentContractId ?? null, semanticBinding: contract.semanticBinding,
      timeWindows: contract.timeWindows, admittedAt: new Date().toISOString() });
  }

  record(record) {
    if (this.snapshots.some(item => item.artifactId === record.queryArtifactId)) return;
    this.snapshots.push({ contractId: record.contractId, artifactId: record.queryArtifactId, dataHash: record.dataHash,
      queryFingerprint: record.queryFingerprint, capturedAt: new Date().toISOString() });
  }

  manifest() {
    return { id: this.id, contextVersion: this.contextVersion, plans: [...this.plans.values()],
      snapshots: this.snapshots, consistency: 'READ_AT_DIFFERENT_TIMES',
      limitation: '各查询为独立读取；持续更新的数据不保证数据库级同一时点快照。' };
  }
}
