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

export function executableAtomicDefinition(indicator, dataset, fields = []) {
  const spec = indicator?.raw?.semanticDefinition;
  const byName = new Map(fields.map(field => [String(field.fieldName), field]));
  if (!spec || spec.schemaVersion !== 1) return { eligible: false, reason: 'UNSUPPORTED_DEFINITION_VERSION' };
  if (Number(spec.datasetId) !== Number(dataset?.id)) return { eligible: false, reason: 'DATASET_MISMATCH' };
  if (!Array.isArray(spec.grain) || spec.grain.length === 0) return { eligible: false, reason: 'GRAIN_REQUIRED' };
  if (!Array.isArray(spec.allowedDimensions)) return { eligible: false, reason: 'DIMENSIONS_NOT_DECLARED' };
  if (spec.grain.some(field => !fields.some(item => String(item.fieldName) === String(field)))) return { eligible: false, reason: 'GRAIN_FIELD_UNAVAILABLE' };
  if (!fields.some(field => String(field.fieldName) === String(spec.timeField) && field.role === 'TIME')) return { eligible: false, reason: 'TIME_FIELD_UNAVAILABLE' };
  if (!Array.isArray(spec.metrics) || spec.metrics.length !== 1) return { eligible: false, reason: 'SINGLE_METRIC_REQUIRED' };
  const metric = spec.metrics[0];
  const field = byName.get(String(metric.field));
  if (!field || field.role !== 'METRIC') return { eligible: false, reason: 'METRIC_FIELD_UNAVAILABLE' };
  if (!validateMetricAggregation(field, metric.aggregator)) return { eligible: false, reason: 'AGGREGATION_NOT_ALLOWED' };
  if ((spec.allowedDimensions ?? []).some(name => !fields.some(field => String(field.fieldName) === String(name)
    && ['DIMENSION', 'TIME'].includes(field.role)))) return { eligible: false, reason: 'DIMENSION_FIELD_UNAVAILABLE' };
  if ((spec.fixedFilters ?? []).some(filter => !byName.has(String(filter.field)))) return { eligible: false, reason: 'FILTER_FIELD_UNAVAILABLE' };
  return { eligible: true, spec, metric, field };
}

export function scanGovernedMetricDimensions(indicators, dataset, fields, question = '') {
  const text = String(question).toLowerCase().replace(/\s+/g, '');
  const fieldByName = new Map(fields.map(field => [String(field.fieldName), field]));
  return (indicators ?? []).flatMap(indicator => {
    const spec = indicator.raw?.semanticDefinition;
    if (Number(spec?.datasetId) !== Number(dataset?.id)) return [];
    const aliases = [indicator.name, ...(spec.aliases ?? [])].filter(Boolean);
    if (text && !aliases.some(alias => text.includes(String(alias).toLowerCase().replace(/\s+/g, '')))) return [];
    const definition = executableAtomicDefinition(indicator, dataset, fields);
    if (!definition.eligible) return [];
    return [{ indicatorId: indicator.id, metric: indicator.name,
      metricField: definition.metric.field, aggregator: definition.metric.aggregator,
      dimensions: spec.allowedDimensions.map(name => fieldByName.get(String(name))).filter(Boolean)
        .map(field => ({ field: field.fieldName, name: field.displayName ?? field.fieldName,
          role: field.role, semanticType: field.semanticType })) }];
  });
}

// The local catalog accepts only versioned executable semantic definitions.
export function attachGovernedMetrics(indicators, dataset, fields, question = '') {
  return fields.map(field => {
    const matches = (indicators ?? []).flatMap(indicator => {
      const spec = indicator.raw?.semanticDefinition;
      const executable = executableAtomicDefinition(indicator, dataset, fields);
      if (!executable.eligible || Number(spec?.datasetId) !== Number(dataset.id)) return [];
      if (question && ![indicator.name, ...(spec.aliases ?? [])]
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
        grain: spec.grain, timeField: spec.timeField,
        allowedDimensions: spec.allowedDimensions ?? null, fixedFilters: spec.fixedFilters ?? [] } };
  });
}

export function governedSemanticPolicy(theme, indicators, dataset, fields = []) {
  const metrics = [];
  const filters = [];
  for (const indicator of indicators) {
    const spec = indicator.raw?.semanticDefinition;
    const executable = executableAtomicDefinition(indicator, dataset, fields);
    if (!executable.eligible || Number(spec?.datasetId) !== Number(dataset.id)) continue;
    const aliases = [indicator.name, ...(spec.aliases ?? [])].filter(Boolean);
    const target = { type: 'FIELD', field: executable.metric.field, aggregator: executable.metric.aggregator };
    metrics.push({ id: 'governed:' + indicator.id + ':' + semanticVersion(spec), concept: indicator.name,
      aliases, target, exclusive: true, priority: 10000, description: indicator.description });
    for (const [index, filter] of (spec.fixedFilters ?? []).entries()) filters.push({
      ...filter, id: 'governed-filter:' + indicator.id + ':' + index, concept: indicator.name,
      aliases, priority: 10000, ruleSource: 'semanticPolicy:governed:' + indicator.id,
    });
  }
  const aliasTargets = new Map();
  for (const metric of metrics) for (const alias of [metric.concept, ...(metric.aliases ?? [])]) {
    const key = String(alias).toLowerCase().replace(/\s+/g, '');
    const targetKey = JSON.stringify(metric.target);
    if (aliasTargets.has(key) && aliasTargets.get(key) !== targetKey) {
      throw Object.assign(new Error(`正式指标别名「${alias}」绑定了多个不同度量，需先消除指标定义冲突。`), { code: 'GOVERNED_METRIC_ALIAS_CONFLICT' });
    }
    aliasTargets.set(key, targetKey);
  }
  // Governance definitions take precedence over editable prompt defaults.
  const names = new Set(metrics.flatMap(item => item.aliases));
  return { ...theme, semanticPolicy: { ...theme.semanticPolicy,
    metrics: [...metrics, ...(theme.semanticPolicy?.metrics ?? []).filter(item =>
      ![item.concept, ...(item.aliases ?? [])].some(name => names.has(name)))],
    filters: [...filters, ...(theme.semanticPolicy?.filters ?? [])] } };
}
