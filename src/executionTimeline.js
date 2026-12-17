const DISPLAY_CATEGORIES = {
  UNDERSTAND: { title: '理解问题', stages: ['INTENT', 'SKILL_AUDIT', 'SEMANTIC_RESOLVE', 'SEMANTIC_CONFIRM'] },
  DISCOVER: { title: '查找数据', stages: ['SEMANTIC_DISCOVERY'] },
  EXECUTE: { title: '执行计算', stages: ['PLAN', 'VALIDATE', 'EXECUTE'] },
  ANALYZE: { title: '分析结果', stages: ['RESULT_ANALYST', 'ANALYSIS_CODE', 'RESULT_VALIDATION', 'ANALYZE', 'CODE'] },
  RESPOND: { title: '生成回答', stages: ['RESPOND', 'REFLECT'] },
};

const STAGE_CATEGORY = new Map(
  Object.entries(DISPLAY_CATEGORIES).flatMap(([category, definition]) => (
    definition.stages.map((stage) => [stage, category])
  )),
);

function statusOf(value) {
  const status = String(value ?? '').toUpperCase();
  if (['FAILED', 'ERROR'].includes(status)) return 'error';
  if (['RUNNING', 'IN_PROGRESS'].includes(status)) return 'running';
  if (['SUCCESS', 'COMPLETED', 'DONE', 'COMPLETED_WITH_WARNINGS'].includes(status)) return 'done';
  return 'pending';
}

function timestamp(value) {
  const time = new Date(value ?? 0).getTime();
  return Number.isFinite(time) && time > 0 ? time : 0;
}

function compact(value, limit = 180) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

function categoryForStage(stageCode) {
  return STAGE_CATEGORY.get(String(stageCode ?? '').toUpperCase()) ?? 'UNDERSTAND';
}

function platformTimeline(workflow, processSteps = []) {
  const stages = Array.isArray(workflow?.stages) ? workflow.stages : [];
  const items = [];
  for (const [category, definition] of Object.entries(DISPLAY_CATEGORIES)) {
    const categoryStages = stages.filter((stage) => categoryForStage(stage.code) === category);
    const categorySteps = processSteps.filter((step) => (
      !step?.superseded && categoryForStage(step?.stageCode) === category
    ));
    const visibleStages = categoryStages.filter((stage) => statusOf(stage.status) !== 'pending');
    if (visibleStages.length === 0 && categorySteps.length === 0) continue;
    const error = visibleStages.find((stage) => statusOf(stage.status) === 'error')
      ?? categorySteps.find((step) => statusOf(step.status) === 'error');
    const running = [...visibleStages].reverse().find((stage) => statusOf(stage.status) === 'running')
      ?? [...categorySteps].reverse().find((step) => statusOf(step.status) === 'running');
    const latest = error ?? running ?? categorySteps.at(-1) ?? visibleStages.at(-1);
    const startTimes = [
      ...visibleStages.map((stage) => timestamp(stage.startedAt)),
      ...categorySteps.map((step) => timestamp(step.startedAt)),
    ].filter(Boolean);
    const startedAt = startTimes.length > 0 ? Math.min(...startTimes) : null;
    const durationMs = visibleStages.reduce((sum, stage) => sum + Number(stage.durationMs ?? 0), 0)
      || categorySteps.reduce((sum, step) => sum + Number(step.durationMs ?? 0), 0)
      || null;
    items.push({
      id: `platform-${category.toLowerCase()}`,
      source: 'platform',
      category,
      status: error ? 'error' : running ? 'running' : 'done',
      title: definition.title,
      detail: compact(latest?.detail || latest?.summary || latest?.resultSummary),
      startedAt: startedAt ? new Date(startedAt).toISOString() : null,
      durationMs,
      artifactId: categorySteps.findLast?.((step) => step.artifactId)?.artifactId ?? null,
      sequence: Math.min(
        ...visibleStages.map(stage => Number(stage.eventSequence ?? stage.sequence ?? Number.MAX_SAFE_INTEGER)),
        ...categorySteps.map(step => Number(step.sequence ?? Number.MAX_SAFE_INTEGER)),
      ),
      audit: {
        source: 'yolo-workflow',
        stages: visibleStages.map(stage => ({ code: stage.code, status: stage.status, summary: stage.summary })),
        tools: categorySteps.map(step => ({ name: step.name, status: step.status })),
      },
    });
  }
  return items;
}

function upsert(items, incoming) {
  if (!incoming?.id || !incoming?.title) return;
  const index = items.findIndex((item) => item.id === incoming.id);
  if (index < 0) items.push(incoming);
  else items[index] = { ...items[index], ...incoming, sequence: items[index].sequence ?? incoming.sequence };
}

function timelineOrder(item, fallback = 0) {
  const sequence = Number(item?.sequence);
  if (Number.isFinite(sequence)) return sequence;
  const time = timestamp(item?.startedAt ?? item?.occurredAt ?? item?.timestamp);
  return time || fallback;
}

function codexTimeline(codexEvents = [], processSteps = []) {
  const items = [];
  for (const event of codexEvents) {
    if (event?.type === 'codex_plan_updated') {
      for (const [index, step] of (event.steps ?? []).entries()) {
        const status = statusOf(step.status);
        if (status === 'pending') continue;
        upsert(items, {
          id: `codex-plan-${step.id ?? index + 1}`,
          source: 'codex',
          category: step.category ?? 'UNDERSTAND',
          status,
          title: compact(step.title || `步骤 ${index + 1}`, 80),
          detail: compact(step.detail),
          startedAt: event.timestamp ?? null,
          durationMs: null,
          artifactId: null,
          sequence: Number(event.seq ?? items.length + 1) + (index / 1000),
          audit: { source: 'codex-plan', eventSequence: event.seq ?? null, planStepId: String(step.id ?? index + 1) },
        });
      }
    } else if (event?.type === 'codex_turn_completed') {
      for (const item of items) {
        if (item.status === 'running') {
          item.status = String(event.status).toLowerCase() === 'failed' ? 'error' : 'done';
        }
      }
    }
  }
  for (const step of processSteps.filter((item) => !item?.superseded)) {
    const review = step.review?.details ?? {};
    upsert(items, {
      id: `tool-${step.id}`,
      source: 'tool',
      category: categoryForStage(step.stageCode),
      status: statusOf(step.status),
      title: compact(step.title || step.name || '执行数据工具', 80),
      detail: compact(step.detail || step.resultSummary),
      startedAt: step.startedAt ?? null,
      durationMs: step.durationMs ?? null,
      artifactId: step.artifactId ?? null,
      sequence: Number(step.sequence ?? timelineOrder(step, items.length + 1)),
      audit: {
        source: 'yolo-tool', eventSequence: step.sequence ?? null,
        occurredAt: step.occurredAt ?? step.startedAt ?? null,
        workflowStage: step.stageCode ?? null, action: step.name ?? null,
        contractId: step.contractId ?? review.contractId ?? null,
        queryFingerprint: step.queryFingerprint ?? review.queryFingerprint ?? null,
        dataHash: step.dataHash ?? review.dataHash ?? null,
        artifactId: step.artifactId ?? null,
      },
    });
  }
  const completed = codexEvents.some((event) => event?.type === 'codex_turn_completed');
  return items
    .filter((item) => !completed || item.status !== 'pending')
    .sort((left, right) => timelineOrder(left) - timelineOrder(right));
}

export function buildExecutionTimeline({ workflow, processSteps = [], codexEvents = [], runtimeMode = '' } = {}) {
  const hasCodexProgress = String(runtimeMode).toLowerCase() === 'codex' || codexEvents.some((event) => (
    event?.type === 'codex_plan_updated'
    || event?.type === 'codex_item'
    || event?.type === 'codex_turn_completed'
  ));
  return hasCodexProgress
    ? codexTimeline(codexEvents, processSteps)
    : platformTimeline(workflow, processSteps)
      .sort((left, right) => timelineOrder(left) - timelineOrder(right));
}

export { DISPLAY_CATEGORIES, categoryForStage, statusOf };
