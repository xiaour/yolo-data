function invalid(message) {
  throw Object.assign(new Error(message), { statusCode: 400 });
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function validateLocalIndicator(payload) {
  if (!isRecord(payload)) invalid('本地指标请求必须是 JSON 对象');
  for (const key of ['name', 'bizName']) {
    if (typeof payload[key] !== 'string' || !payload[key].trim()) {
      invalid('指标名称和指标标识必须是非空文本');
    }
  }
  for (const key of ['typeName', 'indicatorLevel', 'businessCaliber', 'description', 'owner', 'department']) {
    if (payload[key] !== undefined && typeof payload[key] !== 'string') {
      invalid(`${key} 必须是文本`);
    }
  }
  if (payload.typeId !== undefined && typeof payload.typeId !== 'string'
    && !(typeof payload.typeId === 'number' && Number.isFinite(payload.typeId))) {
    invalid('typeId 必须是文本或数字');
  }
  const level = (payload.indicatorLevel ?? 'ATOMIC').trim().toUpperCase();
  if (!['ATOMIC', 'DERIVED'].includes(level)) invalid('indicatorLevel 必须是 ATOMIC 或 DERIVED');
  const status = payload.status === undefined ? 1 : payload.status;
  if (![0, 1, '0', '1'].includes(status)) invalid('status 必须是 0 或 1');
  for (const key of ['metrics', 'dimensions', 'models']) {
    if (payload[key] !== undefined
      && (!Array.isArray(payload[key]) || !payload[key].every(isRecord))) {
      invalid(`${key} 必须是对象数组`);
    }
  }
  if (payload.raw !== undefined && !isRecord(payload.raw)) invalid('raw 必须是 JSON 对象');
  const spec = payload.raw?.semanticDefinition;
  if (spec !== undefined) {
    if (!isRecord(spec) || !Number.isInteger(spec.datasetId) || spec.datasetId < 1
      || !Array.isArray(spec.grain) || !spec.grain.every(field => typeof field === 'string')
      || typeof spec.timeField !== 'string' || !spec.timeField.trim()
      || !Array.isArray(spec.metrics) || !spec.metrics.length) invalid('正式指标必须声明 datasetId、grain、timeField 和 metrics');
    const fields = new Set();
    for (const key of ['aliases', 'allowedDimensions', 'fixedFilters']) {
      if (spec[key] !== undefined && !Array.isArray(spec[key])) invalid('正式指标 ' + key + ' 必须是数组');
    }
    for (const metric of spec.metrics) {
      if (!isRecord(metric) || typeof metric.field !== 'string' || !metric.field
        || !['SUM', 'AVG', 'MIN', 'MAX', 'COUNT', 'COUNT_DISTINCT'].includes(metric.aggregator)) invalid('正式指标的字段或聚合无效');
      if (fields.has(metric.field)) invalid('正式指标字段不能重复');
      fields.add(metric.field);
    }
    const checkFormula = (node, depth = 0) => {
      if (!isRecord(node) || depth > 24) invalid('正式指标公式无效');
      if (node.field) {
        if (!fields.has(node.field)) invalid('公式引用了未登记的基础指标');
        const metric = spec.metrics.find(item => item.field === node.field);
        if (node.aggregator && node.aggregator !== metric.aggregator) invalid('公式聚合与基础指标冲突');
        return;
      }
      if (!['ADD', 'SUBTRACT', 'MULTIPLY', 'DIVIDE'].includes(node.op)) invalid('正式指标公式操作无效');
      checkFormula(node.left, depth + 1); checkFormula(node.right, depth + 1);
    };
    if (spec.formula) checkFormula(spec.formula);
    if (spec.metrics.length > 1 && !spec.formula) invalid('多基础指标必须声明公式');
    for (const filter of spec.fixedFilters ?? []) {
      if (!isRecord(filter) || !filter.field || !['=', '!=', 'IN', 'NOT_IN', '>', '>=', '<', '<='].includes(filter.operator)
        || filter.value === undefined) invalid('正式指标固定过滤无效');
    }
  }
  return { ...payload, status: Number(status), indicatorLevel: level };
}
