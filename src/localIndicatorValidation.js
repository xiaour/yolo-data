function invalid(message) {
  throw Object.assign(new Error(message), { statusCode: 400 });
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function validateLocalIndicator(payload) {
  if (!isRecord(payload)) invalid('本地指标请求必须是 JSON 对象');
  if (typeof payload.name !== 'string' || !payload.name.trim()) invalid('指标名称必须是非空文本');
  if (payload.description !== undefined && typeof payload.description !== 'string') invalid('description 必须是文本');
  const status = payload.status === undefined ? 1 : payload.status;
  if (![0, 1, '0', '1'].includes(status)) invalid('status 必须是 0 或 1');
  if (payload.raw !== undefined && !isRecord(payload.raw)) invalid('raw 必须是 JSON 对象');
  const spec = payload.raw?.semanticDefinition;
  if (!isRecord(spec) || spec.schemaVersion !== 1 || !Number.isInteger(spec.datasetId) || spec.datasetId < 1
    || !Array.isArray(spec.grain) || !spec.grain.length || !spec.grain.every(field => typeof field === 'string')
    || typeof spec.timeField !== 'string' || !spec.timeField.trim()
    || !Array.isArray(spec.metrics) || spec.metrics.length !== 1 || spec.formula !== undefined) {
    invalid('指标必须使用 schemaVersion=1 的新版定义，并声明数据集、粒度、时间字段和单一度量');
  }
  {
    const fields = new Set();
    for (const key of ['aliases', 'allowedDimensions', 'fixedFilters']) {
      if (spec[key] !== undefined && !Array.isArray(spec[key])) invalid('正式指标 ' + key + ' 必须是数组');
    }
    if (spec.aliases?.some(alias => typeof alias !== 'string' || !alias.trim() || alias.length > 100)) invalid('正式指标别名必须为 1–100 字符的文本');
    for (const key of ['grain', 'allowedDimensions']) {
      if (spec[key]?.some(field => typeof field !== 'string' || !field.trim())) invalid('正式指标字段映射必须是非空字段名');
      if (new Set((spec[key] ?? []).map(field => String(field).trim())).size !== (spec[key] ?? []).length) invalid('正式指标字段映射不能重复');
    }
    for (const metric of spec.metrics) {
      if (!isRecord(metric) || typeof metric.field !== 'string' || !metric.field
        || !['SUM', 'AVG', 'MIN', 'MAX', 'COUNT', 'COUNT_DISTINCT'].includes(metric.aggregator)) invalid('正式指标的字段或聚合无效');
      if (fields.has(metric.field)) invalid('正式指标字段不能重复');
      fields.add(metric.field);
    }
    for (const filter of spec.fixedFilters ?? []) {
      if (!isRecord(filter) || !filter.field || !['=', '!=', 'IN', 'NOT_IN', '>', '>=', '<', '<='].includes(filter.operator)
        || filter.value === undefined) invalid('正式指标固定过滤无效');
    }
  }
  return { name: payload.name.trim(), description: String(payload.description ?? '').trim(), status: Number(status),
    raw: { semanticDefinition: { schemaVersion: 1, datasetId: spec.datasetId, grain: [...spec.grain],
      timeField: spec.timeField.trim(), aliases: [...(spec.aliases ?? [])],
      allowedDimensions: [...(spec.allowedDimensions ?? [])], metrics: spec.metrics.map(metric => ({ ...metric })),
      fixedFilters: [...(spec.fixedFilters ?? [])].map(filter => ({ ...filter })) } } };
}
