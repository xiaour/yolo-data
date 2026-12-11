// 查询契约的语义治理校验层：条件绑定校验、确定性信号检查、过滤与范围的
// 溯源验证、映射溯源、后处理与分析管线的治理校验。被
// QueryContractCompiler 的编译流程逐阶段调用；字段解析原语来自
// queryContractResolution.js，时间提及解析来自 timeSemantics.js。
import { extractTemporalMentions } from './timeSemantics.js';
import { extractTimeGrainExpression, inferAnalysisMode } from './queryIntent.js';
import { SUPPORTED_CALCULATIONS } from './queryContractResolution.js';
import {
  canonicalField,
  compact,
  coreAliases,
  dateRangeContains,
  fieldAliases,
  isDateField,
  normalizeDateWindowFromMention,
  normalizeWindowRange,
  parseChineseNumber,
  resolveField,
  resolveTopN,
  textHasRule,
  valueAppearsInText,
} from './queryContractResolution.js';

export function bindMentionWindows(question, windows, now, conditions = []) {
  const mentions = extractTemporalMentions(question, now);
  const issues = [];
  const addedConditions = [];
  const addedWindowExpressions = [];
  const bound = (windows ?? []).map((window) => ({ ...window }));
  const findTimeCondition = (mentionText) => conditions.find((condition) => {
    if (condition.kind !== 'TIME') {
      return false;
    }
    const source = compact(condition.sourceText);
    return source && (
      source.includes(mentionText)
      || mentionText.includes(source)
    );
  });
  const ensureTimeCondition = (mention) => {
    const mentionText = compact(mention.expression);
    const existing = findTimeCondition(mentionText);
    if (existing) {
      return existing;
    }
    let index = conditions.length + 1;
    while (conditions.some((condition) => condition.id === `time-auto-${index}`)) {
      index += 1;
    }
    const condition = {
      id: `time-auto-${index}`,
      sourceText: mention.expression,
      kind: 'TIME',
      status: 'RESOLVED',
    };
    conditions.push(condition);
    addedConditions.push(condition);
    return condition;
  };
  for (const mention of mentions.sort(
    (left, right) => right.expression.length - left.expression.length,
  )) {
    const mentionText = compact(mention.expression);
    const condition = ensureTimeCondition(mention);
    const index = bound.findIndex((window) => {
      const dateInfo = mention.dateInfo ?? {};
      if (
        dateInfo.startDate
        && dateInfo.endDate
        && String(window.startDate ?? '') === String(dateInfo.startDate)
        && String(window.endDate ?? '') === String(dateInfo.endDate)
      ) {
        return true;
      }
      const values = [window.sourceText, window.label, window.ruleSource];
      return values.some((value) => {
        const current = compact(value);
        return current && (
          current.includes(mentionText)
          || mentionText.includes(current)
        );
      });
    });
    if (index < 0) {
      bound.push(normalizeWindowRange(normalizeDateWindowFromMention({
        sourceText: mention.expression,
        label: mention.expression,
        expression: mention.expression,
        conditionIds: [condition.id],
      }, mention)));
      addedWindowExpressions.push(mention.expression);
      continue;
    }
    const existingWindow = bound[index];
    const normalizedMention = normalizeDateWindowFromMention(existingWindow, mention);
    const incomingMentionText = compact(mention.expression);
    const samePrimaryMention = [existingWindow.sourceText, existingWindow.label]
      .map(compact)
      .filter(Boolean)
      .some((value) => value === incomingMentionText);
    const explicitRange = /(?:到|至|~|—|－|-)/.test(mention.expression);
    const mentionIsNarrower = dateRangeContains(
      existingWindow.startDate,
      existingWindow.endDate,
      normalizedMention.startDate,
      normalizedMention.endDate,
    );
    bound[index] = normalizeWindowRange(
      mentionIsNarrower
        ? (samePrimaryMention && !explicitRange ? normalizedMention : existingWindow)
        : normalizedMention,
    );
    bound[index].conditionIds = [
      ...new Set([
        ...(bound[index].conditionIds ?? []),
        condition.id,
      ]),
    ];
  }
  return {
    mentions,
    windows: bound.map(normalizeWindowRange),
    issues,
    addedConditions,
    addedWindowExpressions,
  };
}

export function validateConditionBindings(conditions, {
  metricFields,
  derivedMetrics = [],
  dimensionFields,
  filterFields,
  scopeModifiers,
  timeWindows,
  limit,
  calculation,
  scope,
}) {
  const issues = [];
  const conditionsById = new Map(conditions.map((condition) => [condition.id, condition]));
  const links = {
    METRIC: metricFields,
    DIMENSION: dimensionFields,
    FILTER: filterFields,
    SCOPE: scopeModifiers,
    TIME: timeWindows,
    DERIVED: derivedMetrics,
  };
  for (const condition of conditions) {
    if (condition.status === 'UNRESOLVED') {
      issues.push({
        level: 'ERROR',
        code: 'UNRESOLVED_CONDITION',
        conditionId: condition.id,
        message: `条件未解析，禁止执行: ${condition.sourceText || condition.reason || condition.id}`,
      });
      continue;
    }
    const candidates = links[condition.kind];
    if (condition.kind === 'LIMIT') {
      if (!Number.isFinite(Number(limit)) || Number(limit) <= 0) {
        issues.push({
          level: 'ERROR',
          code: 'LIMIT_NOT_RESOLVED',
          conditionId: condition.id,
          message: `行数限制未解析: ${condition.sourceText}`,
        });
      }
      continue;
    }
    if (condition.kind === 'COMPARISON') {
      const hasComparison = calculation?.type === 'PERIOD_COMPARISON'
        || timeWindows.length >= 2
        || dimensionFields.length > 0;
      if (!hasComparison) {
        issues.push({
          level: 'ERROR',
          code: 'COMPARISON_NOT_RESOLVED',
          conditionId: condition.id,
          message: `对比条件未解析: ${condition.sourceText}`,
        });
      }
      continue;
    }
    if (condition.kind === 'CALCULATION') {
      const type = String(calculation?.type ?? 'NONE').toUpperCase();
      const hasDerivedMetric = derivedMetrics.some((metric) => (
        (metric.conditionIds ?? []).includes(condition.id)
      ));
      if (type === 'NONE' && !hasDerivedMetric) {
        issues.push({
          level: 'ERROR',
          code: 'CALCULATION_NOT_RESOLVED',
          conditionId: condition.id,
          message: `计算条件未解析: ${condition.sourceText}`,
        });
      } else if (!SUPPORTED_CALCULATIONS.has(type)) {
        issues.push({
          level: 'ERROR',
          code: 'CALCULATION_UNSUPPORTED',
          conditionId: condition.id,
          message: `当前工作流不支持该计算口径: ${type}`,
        });
      }
      continue;
    }
    if (
      condition.kind === 'RESULT_ACTION'
      || condition.kind === 'OTHER'
      || condition.kind === 'ANALYSIS_STAGE'
    ) {
      continue;
    }
    if (!Array.isArray(candidates) || !candidates.some(
      (item) => item.conditionIds?.includes(condition.id),
    )) {
      issues.push({
        level: 'ERROR',
        code: 'CONDITION_BINDING_MISSING',
        conditionId: condition.id,
        message: `${condition.kind} 条件没有绑定到查询元素: ${
          condition.sourceText || condition.id
        }`,
      });
    }
  }

  for (const field of [
    ...metricFields,
    ...dimensionFields,
    ...filterFields,
    ...(derivedMetrics ?? []),
  ]) {
    for (const conditionId of field.conditionIds ?? []) {
      const condition = conditionsById.get(conditionId);
      if (!condition) {
        issues.push({
          level: 'ERROR',
          code: 'UNKNOWN_CONDITION_REFERENCE',
          message: `查询元素引用了不存在的条件: ${conditionId}`,
        });
      }
    }
  }
  return issues;
}

export function validateDeterministicSignals({
  question,
  metricFields,
  derivedMetrics = [],
  dimensionFields,
  filterFields,
  availableMetrics,
  availableDimensions,
  fieldType,
  timeWindows,
  limit,
  calculation,
  vocabularyResolver = null,
}) {
  const issues = [];
  const text = String(question ?? '');
  const topN = vocabularyResolver?.({ question })?.topN ?? resolveTopN(text);
  if (Number.isFinite(topN) && topN > 0) {
    if (!dimensionFields.some((dimension) => dimension.isTime !== true)) {
      issues.push({
        level: 'ERROR',
        code: 'RANKING_DIMENSION_REQUIRED',
        message: `问题要求排名前 ${topN}，但契约没有业务拆解维度。`,
      });
    }
    if (Number(limit) > topN && !derivedMetrics.some(metric => metric.type === 'SHARE_OF_TOTAL')) {
      issues.push({
        level: 'ERROR',
        code: 'RANKING_LIMIT_MISMATCH',
        message: `问题要求前 ${topN} 行，但查询限制为 ${limit} 行。`,
      });
    }
  }

  const timeGrainIntent = extractTimeGrainExpression(text, vocabularyResolver);
  if (timeGrainIntent) {
    const hasGrain = String(calculation?.timeGrain ?? '').toUpperCase() === timeGrainIntent.grain;
    const hasTimeDimension = dimensionFields.some((dimension) => dimension.isTime === true);
    if (!hasGrain || !hasTimeDimension) {
      issues.push({
        level: 'ERROR',
        code: 'TIME_GRAIN_NOT_RESOLVED',
        message: `问题要求按 ${timeGrainIntent.grain} 分组，但契约缺失时间维度或时间粒度。`,
      });
    }
  }

  if (
    /趋势|走势/.test(text)
    && !dimensionFields.some((dimension) => dimension.isTime === true)
  ) {
    issues.push({
      level: 'ERROR',
      code: 'TREND_TIME_DIMENSION_REQUIRED',
      message: '问题要求趋势展示，但契约没有绑定时间维度。',
    });
  }

  if (inferAnalysisMode(text).mode === 'ATTRIBUTION') {
    const hasComparison = String(calculation?.type ?? '').toUpperCase() === 'PERIOD_COMPARISON'
      || timeWindows.length >= 2;
    if (!hasComparison) {
      issues.push({
        level: 'ERROR',
        code: 'ATTRIBUTION_COMPARISON_REQUIRED',
        message: '归因分析必须提供本期与等长上期两个时间窗口，不得先反问用户对比基准。',
      });
    }
    if (!dimensionFields.some((dimension) => dimension.isTime !== true)) {
      issues.push({
        level: 'ERROR',
        code: 'ATTRIBUTION_BREAKDOWN_REQUIRED',
        message: '归因分析必须从主题提示词声明的归因维度中选择业务拆解维度，不得只返回总量。',
      });
    }
  }

  if (/对比|同比|环比|相比|vs/i.test(text)) {
    const comparisonType = String(calculation?.type ?? 'NONE').toUpperCase();
    if (comparisonType !== 'PERIOD_COMPARISON' && timeWindows.length < 2) {
      issues.push({
        level: 'ERROR',
        code: 'PERIOD_COMPARISON_NOT_RESOLVED',
        message: '问题包含对比语义，但契约没有两个以上周期或周期对比计算。',
      });
    }
  }

  const compactQuestion = compact(text);
  const thresholdSignal = /(?:低于|不超过|小于|大于|高于|不低于|不少于|超过|至少|至多)\s*-?\d/.test(text);
  if (
    thresholdSignal
    && !filterFields.some((filter) => filter.scope === 'AGGREGATE')
  ) {
    issues.push({
      level: 'ERROR',
      code: 'FILTER_THRESHOLD_NOT_BOUND',
      message: '问题包含聚合指标阈值，但契约没有绑定聚合过滤条件。',
    });
  }
  if (/分别|各自|分开/.test(text)) {
    for (const filter of filterFields) {
      if (dimensionFields.some((dimension) => dimension.field === filter.field)) {
        continue;
      }
      const dimension = (availableDimensions ?? []).find((item) => (
        canonicalField(item, fieldType) === filter.field
      ));
      if (!dimension || isDateField(dimension)) {
        continue;
      }
      dimensionFields.push({
        field: filter.field,
        requested: filter.requested,
        mappingMode: filter.mappingMode,
        matchedAlias: filter.matchedAlias,
        sourceText: filter.sourceText,
        timeGrain: '',
        isTime: false,
        ruleSource: filter.ruleSource,
        conditionIds: filter.conditionIds,
      });
    }
  }
  const selectedDimensionFields = new Set(dimensionFields.map((item) => item.field));
  const selectedFilterFields = new Set(filterFields.map((item) => item.field));
  const selectedCoreAliases = new Set(
    (availableDimensions ?? [])
      .filter((dimension) => (
        selectedDimensionFields.has(canonicalField(dimension, fieldType))
        || selectedFilterFields.has(canonicalField(dimension, fieldType))
      ))
      .flatMap((dimension) => coreAliases(dimension, fieldType)),
  );
  for (const dimension of availableDimensions ?? []) {
    if (isDateField(dimension)) {
      continue;
    }
    const field = canonicalField(dimension, fieldType);
    const mentioned = coreAliases(dimension, fieldType).some(
      (alias) => compactQuestion.includes(alias),
    );
    const coreMatched = coreAliases(dimension, fieldType).some(
      (alias) => selectedCoreAliases.has(alias),
    );
    const coveredByMoreSpecificAlias = coreAliases(dimension, fieldType).some(
      (alias) => [...selectedCoreAliases].some(
        (selectedAlias) => (
          selectedAlias.length > alias.length
          && selectedAlias.includes(alias)
        ),
      ),
    );
    if (
      mentioned
      && !selectedDimensionFields.has(field)
      && !selectedFilterFields.has(field)
      && !coreMatched
      && !coveredByMoreSpecificAlias
    ) {
      issues.push({
        level: 'ERROR',
        code: 'DIMENSION_CONDITION_MISSING',
        message: `问题提到了维度「${fieldAliases(dimension, fieldType)[0]}」，但契约没有绑定该维度或过滤条件。`,
      });
    }
  }

  return issues;
}

export function validateFilterTraceability(filters, conditions, ruleSources, sourceText = '') {
  const issues = [];
  const conditionMap = new Map(conditions.map((condition) => [condition.id, condition]));
  for (const filter of filters) {
    const conditionText = (filter.conditionIds ?? [])
      .map((id) => conditionMap.get(id)?.sourceText ?? '')
      .join(' ');
    const direct = valueAppearsInText(
      filter.requestedValue ?? filter.value,
      `${filter.sourceText} ${conditionText}`,
    );
    if (direct) {
      continue;
    }
    const rule = filter.ruleSource
      || (filter.conditionIds ?? [])
        .map((id) => conditionMap.get(id)?.ruleSource ?? '')
        .find(Boolean);
    if (String(rule ?? '').startsWith('semanticPolicy:')) {
      continue;
    }
    if (!textHasRule(sourceText, rule, ruleSources)) {
      issues.push({
        level: 'ERROR',
        code: 'FILTER_RULE_NOT_TRACEABLE',
        message: `过滤值 ${JSON.stringify(filter.value)} 不在问题原文中，且没有可追溯的主题提示词规则: ${
          filter.requested || filter.field
        }`,
      });
    }
  }
  return issues;
}

export function validateScopeTraceability(modifiers, ruleSources, sourceText = '') {
  const issues = [];
  for (const modifier of modifiers ?? []) {
    if (
      String(modifier.ruleSource ?? '').startsWith('semanticPolicy:')
      || String(modifier.ruleSource ?? '').startsWith('analysisSemantics:')
      || (
        modifier.sourceText
        && compact(sourceText).includes(compact(modifier.sourceText))
      )
    ) {
      continue;
    }
    if (!textHasRule(sourceText, modifier.ruleSource, ruleSources)) {
      issues.push({
        level: 'ERROR',
        code: 'SCOPE_RULE_NOT_TRACEABLE',
        message: `全量范围条件没有可追溯的主题规则: ${modifier.sourceText}`,
      });
    }
  }
  return issues;
}

export function buildMappingProvenance({
  sourceType,
  metricFields,
  dimensionFields,
  filterFields,
}) {
  const mappings = [
    ...metricFields.map((field) => ({ kind: 'METRIC', ...field })),
    ...dimensionFields.map((field) => ({ kind: 'DIMENSION', ...field })),
    ...filterFields.map((field) => ({ kind: 'FILTER', ...field })),
  ].map((field) => ({
    kind: field.kind,
    requested: field.requested,
    field: field.field,
    matchedAlias: field.matchedAlias,
    mappingMode: field.mappingMode,
  }));
  const valueMappings = filterFields
    .filter((field) => field.valueMapping)
    .map((field) => ({
      field: field.field,
      requested: field.requested,
      ...field.valueMapping,
    }));
  const fuzzyValueMapping = valueMappings.some((mapping) => mapping.mode === 'FUZZY');
  if (sourceType === 'INDICATOR') {
    return {
      mode: 'INDICATOR_LIBRARY',
      label: '指标库口径',
      confidence: 1,
      requiresAttention: fuzzyValueMapping,
      reason: fuzzyValueMapping
        ? '指标和字段来自指标库，部分过滤值通过高置信度近似枚举映射。'
        : '结果来自指标库已确认的指标定义与字段。',
      fieldMappings: mappings,
      valueMappings,
    };
  }
  const fuzzyMappings = mappings.filter((mapping) => mapping.mappingMode === 'FUZZY');
  if (fuzzyMappings.length > 0) {
    return {
      mode: 'LLM_FUZZY',
      label: '大模型模糊匹配',
      confidence: 0.65,
      requiresAttention: true,
      reason: `以下字段由模型选择后通过名称或描述相似匹配到数据集：${
        fuzzyMappings.map((mapping) => `${mapping.requested} -> ${mapping.field}`).join('，')
      }`,
      fieldMappings: mappings,
      valueMappings,
    };
  }
  const aliasMappings = mappings.filter((mapping) => mapping.mappingMode === 'ALIAS');
  if (aliasMappings.length > 0) {
    return {
      mode: fuzzyValueMapping ? 'LLM_FUZZY' : 'DATASET_ALIAS',
      label: fuzzyValueMapping ? '大模型模糊匹配' : '数据集字段语义匹配',
      confidence: 0.88,
      requiresAttention: fuzzyValueMapping,
      reason: fuzzyValueMapping
        ? '过滤值通过高置信度近似枚举映射到数据集字段值域。'
        : '结果使用业务数据集，字段通过已登记名称或显示名完成匹配。',
      fieldMappings: mappings,
      valueMappings,
    };
  }
  if (fuzzyValueMapping) {
    return {
      mode: 'LLM_FUZZY',
      label: '大模型模糊匹配',
      confidence: 0.72,
      requiresAttention: true,
      reason: '过滤值通过高置信度近似枚举映射到数据集字段值域。',
      fieldMappings: mappings,
      valueMappings,
    };
  }
  return {
    mode: 'DATASET_EXACT',
    label: '数据集字段精确匹配',
    confidence: 1,
    requiresAttention: false,
    reason: '结果直接使用业务数据集中精确匹配的指标和维度字段。',
    fieldMappings: mappings,
    valueMappings,
  };
}

export function validatePostProcessing({
  postProcessing,
  sourceType,
  metricFields,
  dimensionFields,
  metricAvailable,
  dimensionAvailable,
  fieldType,
  metricType,
  issues,
}) {
  if (!postProcessing) {
    return;
  }
  if (sourceType !== 'BUSINESS_DATASET') {
    issues.push({
      level: 'ERROR',
      code: 'POST_PROCESSING_REQUIRES_DATASET',
      message: '值归并、同比计算和透视输出必须使用业务数据集查询。',
    });
    return;
  }
  const dimensions = dimensionAvailable.filter((field) => field.role !== 'METRIC');
  const selectedMetrics = new Set(metricFields.map((field) => field.field));
  const selectedDimensions = new Set(dimensionFields.map((field) => field.field));
  const groupedField = postProcessing.groupValues?.outputField;
  if (postProcessing.groupValues) {
    const resolved = resolveField(
      postProcessing.groupValues.field,
      dimensions,
      fieldType,
    );
    if (resolved) {
      postProcessing.groupValues.field = canonicalField(resolved, fieldType);
    }
    if (!resolved || !selectedDimensions.has(canonicalField(resolved, fieldType))) {
      issues.push({
        level: 'ERROR',
        code: 'POST_PROCESSING_GROUP_FIELD_UNRESOLVED',
        message: `值归并字段无法映射到当前数据集: ${postProcessing.groupValues.field ?? '-'}`,
      });
    }
    if (!String(postProcessing.groupValues.outputField ?? '').trim()) {
      issues.push({
        level: 'ERROR',
        code: 'POST_PROCESSING_GROUP_OUTPUT_REQUIRED',
        message: '值归并缺少 outputField。',
      });
    }
  }
  if (postProcessing.periodComparison) {
    const resolved = resolveField(
      postProcessing.periodComparison.metric,
      metricAvailable,
      metricType,
    );
    if (resolved) {
      postProcessing.periodComparison.metric = canonicalField(resolved, metricType);
    }
    if (!resolved || !selectedMetrics.has(canonicalField(resolved, metricType))) {
      issues.push({
        level: 'ERROR',
        code: 'POST_PROCESSING_COMPARISON_METRIC_UNRESOLVED',
        message: `同比计算字段无法映射到当前数据集指标: ${postProcessing.periodComparison.metric ?? '-'}`,
      });
    }
    if (!String(postProcessing.periodComparison.outputField ?? '').trim()) {
      issues.push({
        level: 'ERROR',
        code: 'POST_PROCESSING_COMPARISON_OUTPUT_REQUIRED',
        message: '同比计算缺少 outputField。',
      });
    }
    const comparisonRowFields = postProcessing.periodComparison.rowFields;
    if (Array.isArray(comparisonRowFields) && comparisonRowFields.length > 0) {
      postProcessing.periodComparison.rowFields = comparisonRowFields.map((fieldName) => {
        const rowField = resolveField(fieldName, dimensions, fieldType);
        if (rowField) {
          return canonicalField(rowField, fieldType);
        }
        return String(fieldName ?? '').trim() === String(groupedField ?? '').trim()
          ? groupedField
          : fieldName;
      });
    }
  }
  if (postProcessing.pivot) {
    postProcessing.pivot.rowFields = (postProcessing.pivot.rowFields ?? []).map((fieldName) => {
      const resolved = resolveField(fieldName, dimensions, fieldType);
      if (!resolved || !selectedDimensions.has(canonicalField(resolved, fieldType))) {
        issues.push({
          level: 'ERROR',
          code: 'POST_PROCESSING_PIVOT_ROW_UNRESOLVED',
          message: `透视行字段无法映射到当前数据集: ${fieldName}`,
        });
      }
      return resolved ? canonicalField(resolved, fieldType) : fieldName;
    });
    const columnField = String(postProcessing.pivot.columnField ?? '').trim();
    const resolvedColumn = resolveField(columnField, dimensions, fieldType);
    if (resolvedColumn) {
      postProcessing.pivot.columnField = canonicalField(resolvedColumn, fieldType);
    }
    if (
      !columnField
      || (!resolvedColumn && columnField !== groupedField)
    ) {
      issues.push({
        level: 'ERROR',
        code: 'POST_PROCESSING_PIVOT_COLUMN_UNRESOLVED',
        message: `透视列字段无法映射到当前数据集: ${columnField || '-'}`,
      });
    }
    const comparisonOutput = String(
      postProcessing.periodComparison?.outputField ?? '',
    ).trim();
    postProcessing.pivot.valueFields = (postProcessing.pivot.valueFields ?? []).map((valueField) => {
      const fieldName = typeof valueField === 'string'
        ? valueField
        : valueField?.field;
      const resolved = resolveField(fieldName, metricAvailable, metricType);
      if (
        !resolved
        && String(fieldName ?? '').trim() !== comparisonOutput
      ) {
        issues.push({
          level: 'ERROR',
          code: 'POST_PROCESSING_PIVOT_VALUE_UNRESOLVED',
          message: `透视值字段无法映射到当前数据集: ${fieldName ?? '-'}`,
        });
      }
      const normalizedField = resolved
        ? canonicalField(resolved, metricType)
        : fieldName;
      return typeof valueField === 'string'
        ? normalizedField
        : { ...valueField, field: normalizedField };
    });
  }
}

export function validateAnalysisPipeline({
  question,
  pipeline,
  issues,
}) {
  if (!pipeline) {
    return;
  }
  const stages = pipeline.stages ?? [];
  const consecutiveMonths = String(question ?? '').match(
    /连续\s*(\d+|[一二两三四五六七八九十]+)\s*个?\s*月/,
  );
  if (consecutiveMonths) {
    const requiredMonths = parseChineseNumber(consecutiveMonths[1]);
    const countOutputs = stages
      .filter((stage) => stage.type === 'ROLLUP')
      .flatMap((stage) => stage.outputs ?? [])
      .filter((output) => output.type === 'COUNT_IF' && output.outputField);
    const thresholdFilters = stages
      .filter((stage) => stage.type === 'FILTER')
      .flatMap((stage) => stage.predicate?.conditions ?? [])
      .filter((condition) => (
        countOutputs.some((output) => output.outputField === condition.field)
      ));
    const satisfied = thresholdFilters.some((condition) => {
      const threshold = Number(condition.value);
      return Number.isFinite(threshold)
        && ['>=', '=', '>'].includes(String(condition.operator).toUpperCase())
        && threshold >= requiredMonths;
    });
    if (!satisfied) {
      issues.push({
        level: 'ERROR',
        code: 'ANALYSIS_PIPELINE_QUALIFICATION_DEGRADED',
        phase: 'PLAN',
        message: `用户要求连续 ${requiredMonths} 个月满足条件，分析管线必须保留该最终资格阈值，不得为了返回结果降级为更少月数。`,
      });
    }
  }

  const topN = resolveTopN(question);
  if (Number.isFinite(topN) && topN > 0) {
    const finalLimit = [...stages].reverse().find((stage) => stage.type === 'LIMIT');
    if (!finalLimit) {
      issues.push({
        level: 'ERROR',
        code: 'ANALYSIS_PIPELINE_TOP_N_MISSING',
        phase: 'PLAN',
        message: `问题要求前 ${topN} 行，分析管线缺少最终 LIMIT 阶段。`,
      });
    } else if (Number(finalLimit.value) !== topN) {
      issues.push({
        level: 'ERROR',
        code: 'ANALYSIS_PIPELINE_TOP_N_MISMATCH',
        phase: 'PLAN',
        message: `问题要求前 ${topN} 行，分析管线最终 LIMIT 为 ${finalLimit.value} 行。`,
      });
    }
  }
}
