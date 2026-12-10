import { validateMetricAggregation } from './metricSemantics.js';

const invalid = message => { throw Object.assign(new Error(message), { statusCode: 400 }); };

export async function validateIndicatorDatasetBinding(indicator, businessDatasets) {
  const spec = indicator?.raw?.semanticDefinition;
  if (!spec || spec.schemaVersion !== 1 || !Number.isInteger(Number(spec.datasetId)) || !Array.isArray(spec.grain)
    || !Array.isArray(spec.metrics) || !Array.isArray(spec.allowedDimensions)
    || !Array.isArray(spec.fixedFilters ?? [])) invalid('正式指标的数据集/字段绑定结构无效');
  const dataset = await businessDatasets.getDatasetAsync(spec.datasetId);
  if (!dataset || Number(dataset.status) === 0) invalid('指标绑定的数据集不存在或已停用');
  const fields = await businessDatasets.getDatasetFieldsAsync(dataset.id, true);
  const byName = new Map(fields.map(field => [String(field.fieldName), field]));
  const time = byName.get(String(spec.timeField));
  if (!time || time.role !== 'TIME') invalid('指标时间字段必须是该数据集已启用的时间字段');
  if (!spec.grain.length || new Set(spec.grain.map(String)).size !== spec.grain.length) invalid('指标粒度必须至少包含一个不重复字段');
  if (spec.grain.some(name => !byName.has(String(name)))) invalid('指标粒度包含未启用或不存在的字段');
  if (spec.allowedDimensions?.some(name => !byName.has(String(name))
    || !['TIME', 'DIMENSION'].includes(byName.get(String(name)).role))) invalid('指标允许维度包含无效字段');
  for (const metric of spec.metrics) {
    const field = byName.get(String(metric.field));
    if (!field || field.role !== 'METRIC') invalid('指标度量必须绑定该数据集中已启用的数值指标字段');
    if (!validateMetricAggregation(field, metric.aggregator)) invalid(`字段「${field.displayName ?? field.fieldName}」不允许使用 ${metric.aggregator} 聚合`);
  }
  for (const filter of spec.fixedFilters ?? []) {
    const field = byName.get(String(filter.field));
    if (!field) invalid('指标固定过滤引用了未启用或不存在的字段');
    const operator = String(filter.operator).toUpperCase();
    if (field.allowedOperators?.length && !field.allowedOperators.map(value => String(value).toUpperCase()).includes(operator)) invalid('指标固定过滤的操作符不被该字段允许');
    if (filter.value === null || typeof filter.value === 'object' && !Array.isArray(filter.value)) invalid('指标固定过滤值必须是标量或值列表');
    if (['IN', 'NOT_IN'].includes(operator) && !Array.isArray(filter.value)) invalid('IN / NOT_IN 固定过滤必须提供值数组');
  }
  return { datasetId: Number(dataset.id), table: `${dataset.schemaName}.${dataset.primaryTable}`, fields };
}
