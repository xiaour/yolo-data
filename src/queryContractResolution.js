// 查询契约的输入解析层：字段别名与解析、条件/指标/维度规整、
// 过滤值解析（含语义值与值澄清码）、时间窗口与中文数量词（TopN）。
// 语义治理校验层见 queryContractValidation.js；编排入口是
// queryContractCompiler.js 的 QueryContractCompiler。
import { inferAnalysisMode } from './queryIntent.js';
import { resolveSemanticValue } from './semanticValues.js';
import { normalizeLikePattern, resolveFilterScope } from './querySemantics.js';
import { VALUE_CLARIFICATION_CODES } from './valueClarification.js';
export const CONDITION_KINDS = new Set([
  'METRIC',
  'DIMENSION',
  'FILTER',
  'SCOPE',
  'TIME',
  'LIMIT',
  'COMPARISON',
  'CALCULATION',
  'ANALYSIS_STAGE',
  'RESULT_ACTION',
  'OTHER',
]);
export const CONDITION_STATUSES = new Set([
  'RESOLVED',
  'UNRESOLVED',
  'NOT_APPLICABLE',
]);
export const SUPPORTED_CALCULATIONS = new Set(['NONE', 'PERIOD_COMPARISON']);
export const TIME_GRAINS = new Set(['DAY', 'WEEK', 'MONTH', 'QUARTER', 'YEAR']);
export const RESULT_ACTION_PATTERN =
  /导出|下载|输出|保存|生成|excel|xlsx|csv|cel|表格|文件/i;
export const PRESENTATION_PATTERN =
  /趋势|走势|折线图|折线展示|图形展示|可视化/;

export function normalizePostProcessing(postProcessing) {
  return postProcessing && typeof postProcessing === 'object'
    ? JSON.parse(JSON.stringify(postProcessing))
    : null;
}

export function uniqueStrings(values) {
  return [...new Set((values ?? []).map((value) => String(value ?? '').trim()).filter(Boolean))];
}

export function compact(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[\s，,。；;：:！!？?、"'“”‘’（）()【】[\]{}]/g, '');
}

export function compactWithoutSuffix(value) {
  return compact(value).replace(
    /(名称|名字|编号|编码|代码|id|name|code)$/i,
    '',
  );
}

export function coreAliases(item, type) {
  return fieldAliases(item, type)
    .map(compactWithoutSuffix)
    .filter((value) => value.length >= 2);
}

export function fieldAliases(item, type = 'DIMENSION') {
  if (type === 'DATASET') {
    return [
      item?.fieldName,
      item?.displayName,
      item?.name,
    ].filter(Boolean).map(String);
  }
  if (type === 'METRIC') {
    return [
      item?.metricBizName,
      item?.bizName,
      item?.metricName,
      item?.name,
    ].filter(Boolean).map(String);
  }
  return [
    item?.dimensionBizName,
    item?.bizName,
    item?.dimensionName,
    item?.name,
  ].filter(Boolean).map(String);
}

export function resolveFieldDetailed(requested, available, type) {
  const target = compact(requested);
  if (!target) {
    return null;
  }
  for (const item of available ?? []) {
    const aliases = fieldAliases(item, type);
    const matchedAlias = aliases.find((alias) => compact(alias) === target);
    if (matchedAlias) {
      const canonical = canonicalField(item, type);
      return {
        item,
        mode: compact(canonical) === target ? 'EXACT' : 'ALIAS',
        matchedAlias,
      };
    }
  }
  for (const item of available ?? []) {
    const aliases = fieldAliases(item, type);
    const matchedAlias = aliases.find((alias) => {
      const normalized = compact(alias);
      return normalized.includes(target) || target.includes(normalized);
    });
    if (matchedAlias) {
      return {
        item,
        mode: 'FUZZY',
        matchedAlias,
      };
    }
  }
  return null;
}

export function resolveField(requested, available, type) {
  return resolveFieldDetailed(requested, available, type)?.item ?? null;
}

export function canonicalField(item, type) {
  if (!item) {
    return '';
  }
  if (type === 'DATASET') {
    return String(item.fieldName ?? '');
  }
  if (type === 'METRIC') {
    return String(item.metricBizName ?? item.bizName ?? item.metricName ?? item.name ?? '');
  }
  return String(
    item.dimensionBizName ?? item.bizName ?? item.dimensionName ?? item.name ?? '',
  );
}

export function isDateField(field) {
  if (field?.role === 'TIME') {
    return true;
  }
  return /(^|_)(date|time|day|week|month|quarter|year)($|_)|sdt|日期|时间|账期/i.test(
    String(field?.fieldName ?? field?.dimensionBizName ?? field?.bizName ?? ''),
  );
}

export function resolveTimeField(available) {
  const candidates = (available ?? []).filter(isDateField);
  return candidates.find((field) => /^(sdt|ds|dt|stat_date|partition_date)$/i.test(
    String(field?.fieldName ?? field?.dimensionBizName ?? field?.bizName ?? ''),
  )) ?? candidates[0] ?? null;
}

export function normalizeCondition(condition, index) {
  const sourceText = String(condition?.sourceText ?? '').trim();
  const originalKind = String(condition?.kind ?? 'OTHER').trim().toUpperCase();
  const originalStatus = String(condition?.status ?? 'UNRESOLVED').trim().toUpperCase();
  const presentationIntent = (
    PRESENTATION_PATTERN.test(sourceText)
    || inferAnalysisMode(sourceText).mode === 'ATTRIBUTION'
  )
    && ['CALCULATION', 'RESULT_ACTION', 'OTHER'].includes(originalKind);
  const kind = presentationIntent ? 'RESULT_ACTION' : originalKind;
  const status = presentationIntent ? 'RESOLVED' : originalStatus;
  return {
    id: String(condition?.id ?? `condition-${index + 1}`),
    sourceText,
    kind: CONDITION_KINDS.has(kind) ? kind : 'OTHER',
    status: CONDITION_STATUSES.has(status) ? status : 'UNRESOLVED',
    reason: String(condition?.reason ?? '').trim(),
    ruleSource: String(condition?.ruleSource ?? '').trim(),
  };
}

export function normalizeConditionIds(value) {
  return uniqueStrings(Array.isArray(value) ? value : [value].filter(Boolean));
}

export function normalizeMetricFields(metrics, available, issues, fieldType = 'METRIC') {
  const normalized = (metrics ?? []).map((metric, index) => {
    const requested = typeof metric === 'string' ? metric : metric?.field;
    const resolution = resolveFieldDetailed(requested, available, fieldType);
    const resolved = resolution?.item ?? null;
    const field = canonicalField(resolved, fieldType);
    const aggregator = String(
      (typeof metric === 'object' ? metric?.aggregator : null) ?? resolved?.aggregator ?? 'SUM',
    ).toUpperCase();
    if (!field) {
      issues.push({
        level: 'ERROR',
        code: 'METRIC_FIELD_UNRESOLVED',
        message: `指标字段无法映射到实时语义定义: ${requested ?? index + 1}`,
      });
    } else if (
      fieldType === 'DATASET'
      && resolved?.role === 'IDENTIFIER'
      && !['COUNT', 'COUNT_DISTINCT'].includes(aggregator)
    ) {
      issues.push({
        level: 'ERROR',
        code: 'IDENTIFIER_METRIC_AGGREGATOR_INVALID',
        message: `标识字段「${requested}」只能使用 COUNT 或 COUNT_DISTINCT 聚合。`,
      });
    }
    return {
      field,
      outputField: String(
        (typeof metric === 'object' ? metric?.outputField : null) ?? field,
      ).trim() || field,
      requested: String(requested ?? ''),
      mappingMode: resolution?.mode ?? 'UNRESOLVED',
      matchedAlias: resolution?.matchedAlias ?? '',
      sourceText: String(
        (typeof metric === 'object' ? metric?.sourceText : null) ?? '',
      ).trim(),
      aggregator,
      conditionIds: normalizeConditionIds(
        typeof metric === 'object' ? metric?.conditionIds : null,
      ),
      internal: metric?.internal === true,
    };
  }).filter((item) => item.field);
  const merged = new Map();
  for (const metric of normalized) {
    const key = `${metric.field}\u001f${metric.aggregator}\u001f${metric.outputField}\u001f${
      metric.conditionIds.join(',')
    }`;
    const existing = merged.get(key);
    if (!existing) {
      merged.set(key, { ...metric });
      continue;
    }
    existing.conditionIds = [
      ...new Set([
        ...(existing.conditionIds ?? []),
        ...(metric.conditionIds ?? []),
      ]),
    ];
    existing.internal = existing.internal || metric.internal;
    if (!existing.sourceText && metric.sourceText) {
      existing.sourceText = metric.sourceText;
      existing.requested = metric.requested;
      existing.mappingMode = metric.mappingMode;
      existing.matchedAlias = metric.matchedAlias;
    }
  }
  const result = [...merged.values()];
  const signatureCounts = new Map();
  for (const metric of result) {
    const signature = `${metric.field}\u001f${metric.aggregator}`;
    signatureCounts.set(signature, (signatureCounts.get(signature) ?? 0) + 1);
  }
  for (const metric of result) {
    const signature = `${metric.field}\u001f${metric.aggregator}`;
    if (signatureCounts.get(signature) > 1 && metric.outputField === metric.field) {
      issues.push({
        level: 'ERROR',
        code: 'METRIC_SCOPE_ALIAS_REQUIRED',
        message: `指标「${metric.field}」在同一契约中使用多个计算口径，必须为每个口径配置唯一的 outputField。`,
      });
    }
  }
  return result;
}

export function normalizeDimensionFields(dimensions, available, issues, fieldType = 'DIMENSION') {
  return (dimensions ?? []).map((dimension, index) => {
    const requested = typeof dimension === 'string' ? dimension : dimension?.field;
    const resolution = resolveFieldDetailed(requested, available, fieldType);
    const resolved = resolution?.item ?? null;
    const field = canonicalField(resolved, fieldType);
    if (!field) {
      issues.push({
        level: 'ERROR',
        code: 'DIMENSION_FIELD_UNRESOLVED',
        message: `维度字段无法映射到实时语义定义: ${requested ?? index + 1}`,
      });
    }
    return {
      field,
      requested: String(requested ?? ''),
      mappingMode: resolution?.mode ?? 'UNRESOLVED',
      matchedAlias: resolution?.matchedAlias ?? '',
      sourceText: String(
        (typeof dimension === 'object' ? dimension?.sourceText : null) ?? '',
      ).trim(),
      timeGrain: String(
        (typeof dimension === 'object' ? dimension?.timeGrain : null) ?? '',
      ).toUpperCase(),
      isTime: isDateField(resolved),
      ruleSource: String(
        (typeof dimension === 'object' ? dimension?.ruleSource : null) ?? '',
      ).trim(),
      conditionIds: normalizeConditionIds(
        typeof dimension === 'object' ? dimension?.conditionIds : null,
      ),
    };
  }).filter((item) => item.field);
}

export function resolveFilterValue(
  value,
  resolvedField,
  operator,
  issues,
  requestedField,
  ruleSource = '',
) {
  const normalizedOperator = String(operator ?? 'IN').toUpperCase();
  const governance = resolvedField?.valueDomain?.governance ?? null;
  if (
    ['IS_NULL', 'IS_NOT_NULL'].includes(normalizedOperator)
    || !resolvedField?.valueDomain?.values?.length
  ) {
    if (
      !['IS_NULL', 'IS_NOT_NULL'].includes(normalizedOperator)
      && String(ruleSource ?? '').startsWith('semanticPolicy:')
      && governance?.allowUnverifiedPolicyValue === true
    ) {
      return {
        value,
        mapping: {
          requested: value,
          resolved: value,
          mode: 'POLICY_DECLARED_UNVERIFIED',
          confidence: 1,
          aliases: [],
          domainStatus: governance.status,
          domainVersion: governance.version,
        },
      };
    }
    if (
      !['IS_NULL', 'IS_NOT_NULL'].includes(normalizedOperator)
      && governance
      && governance.rejectUnknownValue !== false
    ) {
      const domainStatus = String(governance?.status ?? 'UNKNOWN').toUpperCase();
      if (
        domainStatus === 'UNKNOWN'
        || domainStatus === 'REFRESHING'
        || domainStatus === 'FAILED'
      ) {
        issues.push({
          level: 'ERROR',
          code: 'FILTER_DOMAIN_NOT_READY',
          message: `字段「${requestedField}」的默认值域尚未完成初始化，不能验证过滤值。`,
        });
      } else if (domainStatus === 'STALE' || domainStatus === 'PARTIAL') {
        issues.push({
          level: 'ERROR',
          code: domainStatus === 'STALE'
            ? 'FILTER_DOMAIN_STALE'
            : 'FILTER_DOMAIN_PARTIAL',
          message: `字段「${requestedField}」的默认值域状态为 ${domainStatus}，请先刷新值域。`,
        });
      }
    }
    return { value, mapping: null };
  }
  const requestValues = Array.isArray(value) ? value : [value];
  const resolutions = requestValues.map((item) => resolveSemanticValue(
    item,
    resolvedField.valueDomain,
  ));
  const unresolved = resolutions
    .map((resolution, index) => ({ resolution, value: requestValues[index] }))
    .filter((item) => !item.resolution.matched);
  if (unresolved.length > 0) {
    const ruleBound = String(ruleSource ?? '').trim()
      && unresolved.every((item) => valueDeclaredInRule(item.value, ruleSource));
    const policyUnverifiedAllowed = String(ruleSource ?? '').startsWith('semanticPolicy:')
      && governance?.allowUnverifiedPolicyValue === true;
    if (ruleBound || policyUnverifiedAllowed) {
      const resolvedValues = resolutions.map((resolution, index) => (
        resolution.matched ? resolution.value : requestValues[index]
      ));
      return {
        value: Array.isArray(value) ? resolvedValues : resolvedValues[0],
        mapping: {
          requested: value,
          resolved: Array.isArray(value) ? resolvedValues : resolvedValues[0],
          mode: policyUnverifiedAllowed && !ruleBound
            ? 'POLICY_DECLARED_UNVERIFIED'
            : 'RULE',
          confidence: 1,
          aliases: resolutions.map((resolution) => resolution.alias),
          domainStatus: governance?.status ?? null,
          domainVersion: governance?.version ?? null,
        },
      };
    }
    for (const item of unresolved) {
      const candidates = (item.resolution.candidates ?? [])
        .map((candidate) => candidate.value);
      const ambiguous = item.resolution.reason === 'AMBIGUOUS';
      const code = ambiguous
        ? VALUE_CLARIFICATION_CODES.AMBIGUOUS
        : item.resolution.domainStatus === 'STALE'
          ? 'FILTER_DOMAIN_STALE'
          : item.resolution.domainStatus === 'PARTIAL'
            ? 'FILTER_DOMAIN_PARTIAL'
            : VALUE_CLARIFICATION_CODES.NOT_IN_DOMAIN;
      const valueCandidates = code === VALUE_CLARIFICATION_CODES.AMBIGUOUS
        || code === VALUE_CLARIFICATION_CODES.NOT_IN_DOMAIN
        ? candidates
        : [];
      issues.push({
        level: 'ERROR',
        code,
        message: ambiguous
          ? `过滤值「${item.value}」在字段「${requestedField}」中可能匹配多个枚举值：${
            candidates.join('、')}`
          : valueCandidates.length > 0
            ? `过滤值「${item.value}」不在字段「${requestedField}」的默认值域中，最接近的候选值：${
              valueCandidates.join('、')}`
            : `过滤值「${item.value}」不在字段「${requestedField}」的默认值域中`,
        // 结构化候选值：上层据此生成「先选值」的澄清，而不是就同一处歧义展开一串口径反问。
        field: requestedField,
        requestedValue: item.value,
        valueResolution: item.resolution.reason ?? null,
        candidates: valueCandidates,
      });
    }
    return { value, mapping: null };
  }
  const resolvedValues = resolutions.map((resolution) => resolution.value);
  const modes = resolutions.map((resolution) => resolution.mode);
  const mode = modes.includes('FUZZY')
    ? 'FUZZY'
    : modes.includes('ALIAS')
      ? 'ALIAS'
      : 'EXACT';
  return {
    value: Array.isArray(value) ? resolvedValues : resolvedValues[0],
    mapping: {
      requested: value,
      resolved: Array.isArray(value) ? resolvedValues : resolvedValues[0],
      mode,
      confidence: Math.min(...resolutions.map((resolution) => resolution.confidence ?? 1)),
      aliases: resolutions.map((resolution) => resolution.alias),
      domainStatus: governance?.status ?? null,
      domainVersion: governance?.version ?? null,
    },
  };
}

export function normalizeFilters(
  filters,
  available,
  issues,
  fieldType = 'DIMENSION',
  lexicon = null,
) {
  return (filters ?? []).map((filter, index) => {
    const requested = filter?.field ?? filter?.bizName;
    const resolution = resolveFieldDetailed(requested, available, fieldType);
    const resolved = resolution?.item ?? null;
    const field = canonicalField(resolved, fieldType);
    const operator = String(filter?.operator ?? 'IN').toUpperCase();
    const sourceText = String(filter?.sourceText ?? '').trim();
    const value = operator === 'LIKE'
      ? normalizeLikePattern(filter?.value, sourceText)
      : filter?.value;
    const scope = resolveFilterScope({
      field: resolved,
      operator,
      sourceText,
      lexicon,
    });
    if (!field) {
      issues.push({
        level: 'ERROR',
        code: 'FILTER_FIELD_UNRESOLVED',
        message: `过滤字段无法映射到实时语义定义: ${requested ?? index + 1}`,
      });
    }
    const valueResolution = resolveFilterValue(
      value,
      resolved,
      operator,
      issues,
      requested,
      filter?.ruleSource,
    );
    return {
      field,
      requested: String(requested ?? ''),
      mappingMode: resolution?.mode ?? 'UNRESOLVED',
      matchedAlias: resolution?.matchedAlias ?? '',
      operator,
      value: valueResolution.value,
      requestedValue: filter?.value,
      scope,
      valueMapping: valueResolution.mapping,
      sourceText,
      ruleSource: String(filter?.ruleSource ?? '').trim(),
      conditionIds: normalizeConditionIds(filter?.conditionIds),
    };
  }).filter((item) => item.field);
}

export function dedupeFilters(filters = []) {
  const merged = new Map();
  for (const filter of filters) {
    const key = [
      String(filter.field ?? ''),
      String(filter.operator ?? '').toUpperCase(),
      JSON.stringify(
        (Array.isArray(filter.value) ? [...filter.value] : [filter.value])
          .map((value) => String(value ?? ''))
          .sort(),
      ),
      String(filter.scope ?? 'ROW').toUpperCase(),
    ].join('|');
    const existing = merged.get(key);
    if (!existing) {
      merged.set(key, { ...filter });
      continue;
    }
    existing.conditionIds = normalizeConditionIds([
      ...(existing.conditionIds ?? []),
      ...(filter.conditionIds ?? []),
    ]);
    if (!existing.ruleSource && filter.ruleSource) {
      existing.ruleSource = filter.ruleSource;
    }
  }
  return [...merged.values()];
}

export function normalizeScopeModifiers(modifiers) {
  return (modifiers ?? []).map((modifier) => ({
    sourceText: String(modifier?.sourceText ?? '').trim(),
    action: String(modifier?.action ?? 'NO_FILTER').toUpperCase() === 'ALL_SCOPE'
      ? 'ALL_SCOPE'
      : 'NO_FILTER',
    ruleSource: String(modifier?.ruleSource ?? '').trim(),
    conditionIds: normalizeConditionIds(modifier?.conditionIds),
  })).filter((modifier) => modifier.sourceText);
}

export function normalizeTimeWindows(windows, timeField) {
  return (windows ?? []).map((window, index) => ({
    id: String(window?.id ?? `window-${index + 1}`),
    sourceText: String(window?.sourceText ?? window?.expression ?? '').trim(),
    label: String(window?.label ?? window?.sourceText ?? window?.expression ?? '').trim(),
    dateMode: String(window?.dateMode ?? 'BETWEEN').toUpperCase(),
    unit: window?.unit === undefined || window?.unit === null
      ? null
      : Math.max(1, Number(window.unit) || 1),
    period: window?.period ? String(window.period).toUpperCase() : null,
    startDate: window?.startDate ?? null,
    endDate: window?.endDate ?? null,
    dateField: canonicalField(timeField, 'DIMENSION') || null,
    ruleSource: String(window?.ruleSource ?? '').trim(),
    conditionIds: normalizeConditionIds(window?.conditionIds),
  }));
}

export function isResultActionClause(clause) {
  return RESULT_ACTION_PATTERN.test(String(clause ?? ''));
}

export function textHasRule(source, rule, ruleSources) {
  const ruleText = compact(
    String(rule ?? '').replace(/第[一二三四五六七八九十\d]+节[:：]?/g, ''),
  );
  if (!ruleText) {
    return false;
  }
  const candidates = [source, ...(ruleSources ?? [])]
    .map(compact)
    .filter(Boolean);
  if (candidates.some((item) => item.includes(ruleText))) {
    return true;
  }
  const bigrams = [...new Set(
    Array.from({ length: Math.max(0, ruleText.length - 1) }, (_, index) => (
      ruleText.slice(index, index + 2)
    )),
  )];
  if (bigrams.length < 4) {
    return false;
  }
  return candidates.some((item) => {
    const matched = bigrams.filter((bigram) => item.includes(bigram)).length;
    return matched / bigrams.length >= 0.72;
  });
}

export function valueDeclaredInRule(value, ruleSource) {
  const tokens = new Set(
    String(ruleSource ?? '')
      .split(/[\s、,，;；|/+*=：:]+/)
      .map(compact)
      .filter(Boolean),
  );
  const normalized = compact(value);
  return Boolean(normalized && tokens.has(normalized));
}

export function valueAppearsInText(value, text) {
  const target = compact(text);
  const values = Array.isArray(value) ? value : [value];
  return values.every((item) => {
    const normalized = compact(item);
    if (normalized && target.includes(normalized)) {
      return true;
    }
    const numeric = Number(item);
    if (!Number.isFinite(numeric)) {
      return false;
    }
    for (const match of String(text ?? '').matchAll(
      /(-?\d+(?:\.\d+)?)\s*(亿|万|千|百)?/g,
    )) {
      const base = Number(match[1]);
      const multiplier = match[2] === '亿'
        ? 100_000_000
        : match[2] === '万'
          ? 10_000
          : match[2] === '千'
            ? 1_000
            : match[2] === '百'
              ? 100
              : 1;
      if (Number.isFinite(base) && base * multiplier === numeric) {
        return true;
      }
    }
    return false;
  });
}

export function parseChineseNumber(value) {
  const digits = {
    一: 1,
    二: 2,
    两: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
    九: 9,
  };
  const text = String(value ?? '');
  if (/^\d+$/.test(text)) {
    return Number(text);
  }
  const tenIndex = text.indexOf('十');
  if (tenIndex >= 0) {
    const tens = tenIndex === 0 ? 1 : digits[text[tenIndex - 1]];
    const ones = text[tenIndex + 1] ? digits[text[tenIndex + 1]] : 0;
    return Number.isFinite(tens) && Number.isFinite(ones)
      ? tens * 10 + ones
      : null;
  }
  return text.length === 1 && digits[text] ? digits[text] : null;
}

export function resolveTopN(text) {
  const match = String(text ?? '').match(
    /top\s*(\d+)|前\s*(\d+|[一二两三四五六七八九十]+)|排名前\s*(\d+|[一二两三四五六七八九十]+)/i,
  );
  return parseChineseNumber(match?.[1] ?? match?.[2] ?? match?.[3]);
}

export function normalizeDateWindowFromMention(window, mention) {
  const dateInfo = mention.dateInfo ?? {};
  return {
    ...window,
    sourceText: window.sourceText || mention.expression,
    label: window.label || mention.expression,
    dateMode: String(dateInfo.dateMode ?? window.dateMode ?? 'BETWEEN').toUpperCase(),
    unit: dateInfo.unit ?? window.unit ?? null,
    period: dateInfo.period ?? window.period ?? null,
    startDate: dateInfo.startDate ?? window.startDate ?? null,
    endDate: dateInfo.endDate ?? window.endDate ?? null,
  };
}

export function endOfMonth(dateText) {
  const match = String(dateText ?? '').match(/^(\d{4})-(\d{2})/);
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) {
    return null;
  }
  const day = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${match[1]}-${match[2]}-${String(day).padStart(2, '0')}`;
}

export function normalizeWindowRange(window) {
  const next = { ...window };
  if (next.startDate && !next.endDate) {
    next.endDate = endOfMonth(next.startDate);
  }
  if (next.startDate && next.endDate && String(next.startDate) > String(next.endDate)) {
    next.endDate = endOfMonth(next.startDate);
  }
  return next;
}

export function dateRangeContains(outerStart, outerEnd, innerStart, innerEnd) {
  return [outerStart, outerEnd, innerStart, innerEnd].every(
    (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value ?? '')),
  ) && String(outerStart) <= String(innerStart)
    && String(outerEnd) >= String(innerEnd)
    && (
      String(outerStart) < String(innerStart)
      || String(outerEnd) > String(innerEnd)
    );
}
