// 业务数据集与指标的字段映射助手：把用户请求的指标/维度解析到可用字段、
// 日期字段与时间窗口选择、查询结果的行/列提取。全部纯函数。

export function normalizeDetail(cached, detail) {
  const indicator = detail?.indicator ?? detail ?? {};
  return {
    ...cached,
    ...indicator,
    id: indicator.id ?? cached.id,
    metrics: detail?.metrics ?? indicator.metrics ?? cached.metrics ?? [],
    dimensions: detail?.dimensions ?? indicator.dimensions ?? cached.dimensions ?? [],
    models: detail?.models ?? indicator.models ?? cached.models ?? [],
    sources: detail?.sources ?? [],
  };
}

export function normalizeIndicatorSummary(indicator) {
  const source = indicator?.indicator ?? indicator ?? {};
  return {
    ...source,
    id: String(source.id ?? source.source_id ?? ''),
    metrics: indicator.metrics ?? [],
    dimensions: indicator.dimensions ?? [],
    models: indicator.models ?? [],
  };
}

export function defaultMappingProvenance({ indicator = null, dataset = null } = {}) {
  if (indicator) {
    return {
      mode: 'INDICATOR_LIBRARY',
      label: '指标库口径',
      confidence: 1,
      requiresAttention: false,
      reason: '结果来自指标库已确认的指标定义与字段。',
      fieldMappings: [],
    };
  }
  if (dataset) {
    return {
      mode: 'DATASET_EXACT',
      label: '数据集字段精确匹配',
      confidence: 1,
      requiresAttention: false,
      reason: '结果直接使用业务数据集中精确匹配的指标和维度字段。',
      fieldMappings: [],
    };
  }
  return null;
}

export function metricVariables(metrics) {
  return {
    bizNames: metrics.map((metric) => metric.metricBizName ?? metric.bizName).filter(Boolean),
    labels: metrics.map((metric) => metric.metricName ?? metric.name).filter(Boolean),
  };
}

export function dimensionVariables(dimensions) {
  return {
    bizNames: dimensions.map(
      (dimension) => dimension.dimensionBizName ?? dimension.bizName,
    ).filter(Boolean),
    labels: dimensions.map(
      (dimension) => dimension.dimensionName ?? dimension.name,
    ).filter(Boolean),
  };
}

export function mapRequestedDimensions(requested, available) {
  const result = [];
  for (const value of requested ?? []) {
    const normalized = String(value);
    const match = (available ?? []).find((dimension) => [
      dimension.dimensionBizName,
      dimension.bizName,
      dimension.dimensionName,
      dimension.name,
    ].includes(normalized));
    if (match) {
      result.push(match.dimensionBizName ?? match.bizName);
    }
  }
  return [...new Set(result)];
}

export function mapRequestedMetrics(requested, available) {
  const result = [];
  for (const value of requested ?? []) {
    const normalized = String(value);
    const match = (available ?? []).find((metric2) => [
      metric2.metricBizName,
      metric2.bizName,
      metric2.metricName,
      metric2.name,
    ].includes(normalized));
    if (match) {
      result.push(match.metricBizName ?? match.bizName);
    }
  }
  return [...new Set(result)];
}

export function normalizeDateInfo(requested) {
  if (!requested) {
    return {
      dateMode: 'RECENT',
      unit: 7,
      period: 'DAY',
      startDate: null,
      endDate: null,
      dateList: [],
      detectWord: '近7天',
    };
  }
  const dateMode = String(requested.dateMode ?? 'RECENT').toUpperCase();
  const period = String(requested.period ?? 'DAY').toUpperCase();
  return {
    dateMode,
    unit: Math.max(1, Math.min(Number(requested.unit) || 7, 365)),
    period: ['DAY', 'WEEK', 'MONTH', 'QUARTER', 'YEAR'].includes(period) ? period : 'DAY',
    startDate: requested.startDate ?? null,
    endDate: requested.endDate ?? null,
    dateList: [],
    dateField: requested.dateField,
    detectWord: requested.detectWord ?? requested.expression ?? requested.label ?? '',
    expression: requested.expression ?? requested.detectWord ?? requested.label ?? '',
    label: requested.label ?? requested.detectWord ?? requested.expression ?? '',
  };
}

export function selectDateField(dimensions) {
  let selected = null;
  let bestScore = -1;
  for (const dimension of dimensions ?? []) {
    const candidates = [
      dimension.dimensionBizName,
      dimension.bizName,
      dimension.dimensionName,
      dimension.name,
    ].filter(Boolean);
    for (const value of candidates) {
      const text = String(value).toLowerCase();
      let score = -1;
      if (/^(sdt|ds|dt|date|stat_date|partition_date)$/.test(text)) {
        score = 100;
      } else if (/日期|账期/.test(text)) {
        score = 80;
      } else if (/date/.test(text)) {
        score = 60;
      } else if (/time|时间/.test(text)) {
        score = 20;
      }
      if (score > bestScore) {
        bestScore = score;
        selected = String(
          dimension.dimensionBizName
          ?? dimension.bizName
          ?? value,
        );
      }
    }
  }
  return selected;
}

export function selectDatasetTimeField(fields) {
  return (fields ?? []).find((field) => field.fieldName === 'sales_date')
    ?? (fields ?? []).find((field) => field.role === 'TIME')
    ?? null;
}

export function buildDatasetDateRange(question, fields, requested, temporalResolver = null) {
  const parsed = temporalResolver?.({ question }) ?? null;
  if (!parsed || parsed.dateMode === 'ALL') {
    return requested;
  }
  const dateField = selectDatasetTimeField(fields);
  if (!dateField) {
    return requested;
  }
  return {
    field: dateField.fieldName,
    startDate: parsed.startDate ?? null,
    endDate: parsed.endDate ?? null,
  };
}

export function isDateDimensionName(value) {
  return /(^|_)(date|time|day|week|month|year)($|_)|sdt|日期|时间|账期/i.test(
    String(value ?? ''),
  );
}

export function selectRows(queryResult) {
  return queryResult?.resultList
    ?? queryResult?.rows
    ?? queryResult?.data
    ?? [];
}

export function selectColumns(queryResult) {
  return queryResult?.columns ?? [];
}

export function toolStageCode(name) {
  switch (name) {
    case 'search_indicators':
    case 'list_business_datasets':
      return 'SEMANTIC_DISCOVERY';
    case 'get_indicator':
    case 'get_business_dataset_definition':
      return 'SEMANTIC_CONFIRM';
    case 'compile_query_contract':
      return 'PLAN';
    case 'query_indicator':
    case 'query_business_dataset':
    case 'execute_query_contract':
      return 'EXECUTE';
    case 'execute_analysis_code':
      return 'CODE';
    case 'list_workspace_artifacts':
    case 'transform_workspace_artifact':
      return 'ANALYZE';
    default:
      return 'EXECUTE';
  }
}

