import crypto from 'node:crypto';

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
}

export function semanticVersion(value) {
  return crypto.createHash('sha256').update(JSON.stringify(stable(value))).digest('hex').slice(0, 24);
}

export function datasetSemanticSnapshot(dataset, fields = []) {
  const definition = {
    datasetId: Number(dataset.id), datasourceId: dataset.datasourceId,
    table: dataset.primaryTable, schema: dataset.schemaName, config: dataset.config ?? {},
    fields: fields.map(field => Object.fromEntries(['fieldName', 'role', 'semanticType', 'dataType',
      'aggregator', 'unit', 'description', 'enabled', 'allowedOperators', 'additive', 'governedMetric']
      .filter(key => field[key] !== undefined).map(key => [key, field[key]])))
      .sort((a, b) => String(a.fieldName).localeCompare(String(b.fieldName))),
  };
  return { id: 'dataset:' + dataset.id, version: semanticVersion(definition), definition };
}

export function metricReference(dataset, field, aggregator) {
  const definition = {
    field: field.fieldName ?? field.metricBizName ?? field.bizName,
    name: field.displayName ?? field.metricName ?? field.name,
    role: field.role, dataType: field.dataType, semanticType: field.semanticType,
    aggregator: String(field.aggregator ?? 'SUM').toUpperCase(),
    unit: field.unit, description: field.description, allowedAggregators: field.allowedAggregators,
    additive: field.additive,
  };
  return {
    id: 'dataset:' + dataset.id + '/metric:' + definition.field,
    version: semanticVersion(definition), datasetId: Number(dataset.id),
    field: definition.field, aggregator, definition,
    status: field.governedMetric ? 'GOVERNED' : 'DATASET_DEFINED',
    governedMetric: field.governedMetric ?? null,
  };
}

// A registered field aggregation is an executable contract, not model guidance.
export function validateMetricAggregation(field, aggregator) {
  const declared = String(field.aggregator ?? 'SUM').toUpperCase();
  const requested = String(aggregator ?? declared).toUpperCase();
  if (field.role === 'IDENTIFIER') return ['COUNT', 'COUNT_DISTINCT'].includes(requested);
  if (field.role !== 'METRIC') return ['COUNT', 'COUNT_DISTINCT'].includes(requested);
  const allowed = Array.isArray(field.allowedAggregators) ? field.allowedAggregators : [declared];
  return allowed.map(item => String(item).toUpperCase()).includes(requested);
}

export function bindMetricSemantics({ dataset, fields, metrics, issues }) {
  const snapshot = datasetSemanticSnapshot(dataset, fields);
  const references = metrics.map(metric => {
    const field = fields.find(item => item.fieldName === metric.field);
    if (!field) return null;
    if (!validateMetricAggregation(field, metric.aggregator)) issues.push({
      level: 'ERROR', code: 'METRIC_AGGREGATION_CONFLICT',
      message: '字段「' + (field.displayName ?? field.fieldName) + '」不允许 ' + metric.aggregator + ' 聚合，请修改指标定义或选择已登记的聚合方式。',
    });
    return metricReference(dataset, field, metric.aggregator);
  }).filter(Boolean);
  return { dataset: { id: snapshot.id, version: snapshot.version }, metrics: references,
    policyVersion: null, capturedAt: new Date().toISOString() };
}

export function assertSemanticVersion(binding, dataset, fields) {
  if (binding?.dataset && binding.dataset.version !== datasetSemanticSnapshot(dataset, fields).version) {
    throw Object.assign(new Error('数据集语义已经变更，必须重新编译查询契约。'), { code: 'SEMANTIC_VERSION_CHANGED' });
  }
}

// Administrators register executable definitions in local indicator raw JSON.
// Unbound legacy catalog entries stay descriptive and are never labelled governed.
export function attachGovernedMetrics(indicators, dataset, fields, question = '') {
  return fields.map(field => {
    const matches = (indicators ?? []).flatMap(indicator => {
      const spec = indicator.raw?.semanticDefinition;
      if (Number(spec?.datasetId) !== Number(dataset.id)) return [];
      if (question && ![indicator.name, indicator.bizName, ...(spec.aliases ?? [])]
        .filter(Boolean).some(alias => question.includes(alias))) return [];
      const metric = spec.metrics?.find(item => item.field === field.fieldName);
      return metric ? [{ indicator, spec, metric }] : [];
    });
    if (!matches.length) return field;
    const definitions = new Set(matches.map(({ metric, spec }) => semanticVersion({ metric, spec })));
    if (definitions.size !== 1) throw Object.assign(new Error('同一字段存在冲突的正式指标定义：' + field.fieldName), { code: 'METRIC_DEFINITION_CONFLICT' });
    const { indicator, spec, metric } = matches[0];
    return { ...field, aggregator: metric.aggregator, allowedAggregators: [metric.aggregator],
      additive: metric.additive ?? ['SUM', 'COUNT'].includes(metric.aggregator),
      unit: metric.unit ?? field.unit,
      governedMetric: { id: indicator.id, version: semanticVersion(spec), name: indicator.name,
        grain: spec.grain, timeField: spec.timeField, formula: spec.formula ?? null,
        allowedDimensions: spec.allowedDimensions ?? null, fixedFilters: spec.fixedFilters ?? [] } };
  });
}

export function governedSemanticPolicy(theme, indicators, dataset) {
  const metrics = [];
  const filters = [];
  for (const indicator of indicators) {
    const spec = indicator.raw?.semanticDefinition;
    if (Number(spec?.datasetId) !== Number(dataset.id)) continue;
    const aliases = [indicator.name, indicator.bizName, ...(spec.aliases ?? [])].filter(Boolean);
    const target = spec.formula
      ? { type: 'FORMULA', outputField: indicator.bizName, expression: spec.formula, outputFormat: spec.outputFormat ?? 'NUMBER' }
      : { type: 'FIELD', field: spec.metrics[0].field, aggregator: spec.metrics[0].aggregator };
    metrics.push({ id: 'governed:' + indicator.id + ':' + semanticVersion(spec), concept: indicator.name,
      aliases, target, priority: 10000, description: indicator.businessCaliber });
    for (const [index, filter] of (spec.fixedFilters ?? []).entries()) filters.push({
      ...filter, id: 'governed-filter:' + indicator.id + ':' + index, concept: indicator.name,
      aliases, priority: 10000, ruleSource: 'semanticPolicy:governed:' + indicator.id,
    });
  }
  // Governance definitions take precedence over editable prompt defaults.
  const names = new Set(metrics.flatMap(item => item.aliases));
  return { ...theme, semanticPolicy: { ...theme.semanticPolicy,
    metrics: [...metrics, ...(theme.semanticPolicy?.metrics ?? []).filter(item =>
      ![item.concept, ...(item.aliases ?? [])].some(name => names.has(name)))],
    filters: [...filters, ...(theme.semanticPolicy?.filters ?? [])] } };
}
