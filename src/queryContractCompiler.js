import { bindMetricSemantics, semanticVersion } from './metricSemantics.js';
import {
  SUPPORTED_CALCULATIONS,
  TIME_GRAINS,
  canonicalField,
  compact,
  dedupeFilters,
  fieldAliases,
  isDateField,
  isResultActionClause,
  normalizeCondition,
  normalizeDimensionFields,
  normalizeFilters,
  normalizeMetricFields,
  normalizePostProcessing,
  normalizeScopeModifiers,
  normalizeTimeWindows,
  resolveField,
  resolveTimeField,
  resolveTopN,
} from './queryContractResolution.js';
import {
  bindMentionWindows,
  buildMappingProvenance,
  validateAnalysisPipeline,
  validateConditionBindings,
  validateDeterministicSignals,
  validateFilterTraceability,
  validatePostProcessing,
  validateScopeTraceability,
} from './queryContractValidation.js';
import crypto from 'node:crypto';
import { buildPreviousAlignedWindow } from './timeSemantics.js';
import {
  extractTimeGrainExpression,
  inferAnalysisMode,
} from './queryIntent.js';
import {
  normalizeLikePattern,
  resolveFilterScope,
} from './querySemantics.js';
import { normalizeDerivedMetrics } from './derivedMetricNormalize.js';
import {
  attachGateMetadata,
  summarizeGateIssues,
} from './gateRegistry.js';
import { classifyAnalysisSemantics } from './analysisSemantics.js';
import { applySemanticPolicy } from './semanticPolicy.js';
import { resolveBusinessLexicon } from './businessLexicon.js';
import { resolveWithPlugins } from './analysisPluginRegistry.js';
import { VALUE_CLARIFICATION_CODES } from './valueClarification.js';
import { normalizeAnalysisPipeline } from './analysisPipeline.js';
import { CONTRACT_COMPILER_VERSION } from './contractVersion.js';
import {
  applyMetricScopedFilters,
  classifyDerivedInternalMetrics,
} from './scopedMetrics.js';
import {
  auditSemanticCategories,
  buildSemanticCoverage,
  completePlatformSemanticConditions,
} from './semanticCompletion.js';
import { buildSemanticTermRegistry } from './semanticTermRegistry.js';
import { inferConditionBindings } from './conditionBindings.js';
import {
  buildSemanticCoverageReport,
  splitQuestionClauses,
  validateBindingSources,
} from './semanticCoverage.js';
import { compileAnalysisGoals } from './analysisGoals.js';

export class QueryContractCompiler {
  compile({
    question,
    sourceType,
    indicator = null,
    dataset = null,
    availableMetrics = [],
    availableDimensions = [],
    datasetFields = [],
    theme = {},
    scope = {},
    draft = {},
    now = new Date(),
    sourceContext = '',
    vocabularyResolver = null,
  }) {
    const normalizedSourceType = String(sourceType ?? draft.sourceType ?? '').toUpperCase();
    const analysisMode = inferAnalysisMode(question, vocabularyResolver);
    const timeGrainIntent = extractTimeGrainExpression(question, vocabularyResolver);
    const bindingText = String(sourceContext || question || '').trim();
    const issues = [];
    const semanticPolicyApplication = applySemanticPolicy({
      question,
      policy: theme.semanticPolicy,
      draft,
    });
    draft = {
      ...semanticPolicyApplication.draft,
      conditions: [...(semanticPolicyApplication.draft.conditions ?? [])],
    };
    const semanticProfile = classifyAnalysisSemantics(question, now);
    const conditions = draft.conditions
      .map(normalizeCondition)
      .filter((condition) => {
        if (condition.kind !== 'OTHER') {
          return true;
        }
        const sourceText = compact(condition.sourceText);
        return Boolean(sourceText) && compact(bindingText).includes(sourceText);
      });
    const semanticCompletion = completePlatformSemanticConditions(
      semanticProfile,
      conditions,
      resolveTopN,
    );
    auditSemanticCategories(semanticProfile, conditions, issues);
    if (conditions.length === 0) {
      issues.push({
        level: 'ERROR',
        code: 'CONDITION_LEDGER_REQUIRED',
        message: '查询契约必须包含逐项条件账本。',
      });
    }

    const metricAvailable = normalizedSourceType === 'BUSINESS_DATASET'
      ? datasetFields.filter((field) => (
        field.role === 'METRIC' || field.role === 'IDENTIFIER'
      ))
      : availableMetrics;
    const dimensionAvailable = normalizedSourceType === 'BUSINESS_DATASET'
      ? datasetFields
      : availableDimensions;
    const fieldType = normalizedSourceType === 'BUSINESS_DATASET'
      ? 'DATASET'
      : 'DIMENSION';
    const metricType = normalizedSourceType === 'BUSINESS_DATASET'
      ? 'DATASET'
      : 'METRIC';

    let metricFields = normalizeMetricFields(
      draft.metricFields ?? draft.metrics,
      metricAvailable,
      issues,
      metricType,
    );
    const resolveContractMetric = (requested) => {
      const target = String(requested ?? '').trim();
      const targetWithoutPrefix = target.includes('.')
        ? target.slice(target.lastIndexOf('.') + 1).trim()
        : target;
      const contractMetric = metricFields.find((metric) => (
        [metric.outputField, metric.field, metric.requested, metric.matchedAlias]
          .filter(Boolean)
          .some((value) => compact(value) === compact(targetWithoutPrefix))
      ));
      return contractMetric?.outputField
        ?? canonicalField(
          resolveField(targetWithoutPrefix, metricAvailable, metricType),
          metricType,
        );
    };
    let derivedMetrics = normalizeDerivedMetrics(
      draft.derivedMetrics,
      resolveContractMetric,
    );
    if (
      Array.isArray(draft.derivedMetrics)
      && draft.derivedMetrics.length !== derivedMetrics.length
    ) {
      issues.push({
        level: 'ERROR',
        code: 'DERIVED_METRIC_INVALID',
        message: '存在无法解析的派生指标定义。',
      });
    }
    for (const definition of derivedMetrics) {
      for (const operand of definition.operands ?? [definition.left, definition.right].filter(Boolean)) {
        if (
          operand.source !== 'DERIVED'
          && !metricFields.some((metric) => (
            metric.outputField === operand.field
            || metric.field === operand.field
          ))
        ) {
          metricFields.push({
            field: operand.field,
            outputField: operand.field,
            requested: operand.field,
            mappingMode: 'DERIVED',
            matchedAlias: operand.field,
            sourceText: definition.name,
            aggregator: operand.aggregator ?? 'SUM',
            conditionIds: definition.conditionIds ?? [],
            internal: true,
          });
        }
      }
    }
    let dimensionFields = normalizeDimensionFields(
      draft.dimensionFields ?? draft.dimensions,
      dimensionAvailable.filter((field) => field.role !== 'METRIC'),
      issues,
      fieldType,
    );
    const requiresPreferredDatasetTimeField = (
      normalizedSourceType === 'BUSINESS_DATASET'
      && (
        Boolean(timeGrainIntent)
        || analysisMode.mode === 'TREND'
      )
    );
    if (requiresPreferredDatasetTimeField) {
      const preferredTimeField = resolveTimeField(
        dimensionAvailable.filter((field) => field.role !== 'METRIC'),
      );
      if (preferredTimeField) {
        const existingTimeDimension = dimensionFields.find(
          (dimension) => dimension.isTime,
        );
        const field = canonicalField(preferredTimeField, fieldType);
        dimensionFields = dimensionFields.filter(
          (dimension) => !dimension.isTime,
        );
        dimensionFields.unshift({
          field,
          requested: field,
          mappingMode: 'EXACT',
          matchedAlias: fieldAliases(preferredTimeField, fieldType)[0] ?? field,
          sourceText: existingTimeDimension?.sourceText
            ?? timeGrainIntent?.sourceText
            ?? analysisMode.sourceText,
          timeGrain: timeGrainIntent?.grain ?? existingTimeDimension?.timeGrain ?? '',
          isTime: true,
          conditionIds: existingTimeDimension?.conditionIds ?? [],
        });
      }
    }
    if (timeGrainIntent) {
      const timeDimension = dimensionFields.find((dimension) => dimension.isTime);
      if (timeDimension) {
        timeDimension.timeGrain = timeGrainIntent.grain;
        if (!timeDimension.sourceText) {
          timeDimension.sourceText = timeGrainIntent.sourceText;
        }
      } else {
        const timeField = resolveTimeField(
          dimensionAvailable.filter((field) => field.role !== 'METRIC'),
        );
        if (timeField) {
          const field = canonicalField(timeField, fieldType);
          dimensionFields.push({
            field,
            requested: field,
            mappingMode: 'EXACT',
            matchedAlias: fieldAliases(timeField, fieldType)[0] ?? field,
            sourceText: timeGrainIntent.sourceText,
            timeGrain: timeGrainIntent.grain,
            isTime: true,
            conditionIds: [],
          });
        }
      }
    }
    if (analysisMode.mode === 'ATTRIBUTION') {
      let attributionCondition = conditions.find((condition) => (
        condition.kind === 'RESULT_ACTION'
        && inferAnalysisMode(condition.sourceText).mode === 'ATTRIBUTION'
      ));
      if (!attributionCondition) {
        attributionCondition = {
          id: `attribution-${conditions.length + 1}`,
          sourceText: analysisMode.sourceText || '原因',
          kind: 'RESULT_ACTION',
          status: 'RESOLVED',
          reason: '识别为归因分析要求',
          ruleSource: '平台通用归因意图识别',
        };
        conditions.push(attributionCondition);
      }
      for (const dimension of dimensionFields.filter((item) => item.isTime !== true)) {
        if (!dimension.sourceText) {
          dimension.sourceText = attributionCondition.sourceText;
        }
        dimension.conditionIds = [
          ...new Set([
            ...(dimension.conditionIds ?? []),
            attributionCondition.id,
          ]),
        ];
      }
    }
    const compiledAnalysis = compileAnalysisGoals({
      goals: draft.analysisGoals,
      metricFields,
      dimensionFields,
      derivedMetrics,
      issues,
    });
    const analysisGoals = compiledAnalysis.goals;
    derivedMetrics = compiledAnalysis.derivedMetrics;
    const derivedFilterFields = derivedMetrics.map((definition) => ({
      fieldName: definition.outputField,
      displayName: definition.name,
      role: 'METRIC',
      aggregator: 'DERIVED',
    }));
    let filterFields = normalizeFilters(
      draft.filterFields ?? draft.filters,
      [...dimensionAvailable, ...derivedFilterFields],
      issues,
      fieldType,
      resolveBusinessLexicon(theme),
    );
    filterFields = dedupeFilters(filterFields);
    let scopeModifiers = normalizeScopeModifiers([
      ...(draft.scopeModifiers ?? draft.scopeFields ?? []),
      ...semanticCompletion.addedScopeModifiers,
    ]);
    const timeField = resolveTimeField(dimensionAvailable);
    let timeWindows = normalizeTimeWindows(draft.timeWindows ?? draft.dateWindows, timeField);
    const timeBinding = bindMentionWindows(question, timeWindows, now, conditions);
    timeWindows = timeBinding.windows;
    issues.push(...timeBinding.issues);

    if (timeBinding.mentions.length > 0 && !timeField) {
      issues.push({
        level: 'ERROR',
        code: 'TIME_FIELD_UNAVAILABLE',
        message: '问题包含时间条件，但当前语义对象没有可用时间字段。',
      });
    }
    if (analysisMode.mode === 'ATTRIBUTION' && timeWindows.length > 0) {
      const previousWindow = buildPreviousAlignedWindow(timeWindows[0]);
      if (previousWindow && timeBinding.mentions.length <= 1) {
        previousWindow.conditionIds = [
          ...new Set([
            ...(timeWindows[0].conditionIds ?? []),
            ...(timeWindows[1]?.conditionIds ?? []),
          ]),
        ];
        if (timeWindows.length === 1) {
          timeWindows.push(previousWindow);
        } else {
          const existingLabel = String(timeWindows[1].label ?? '').trim();
          const genericComparisonLabel = /^(?:上期|对比期|同期|上期对比期|本期对比期)$/.test(existingLabel);
          timeWindows[1] = {
            ...timeWindows[1],
            ...previousWindow,
            id: timeWindows[1].id ?? previousWindow.id,
            label: genericComparisonLabel
              ? previousWindow.label
              : existingLabel || previousWindow.label,
            expression: genericComparisonLabel
              ? previousWindow.expression
              : timeWindows[1].expression || previousWindow.expression,
            detectWord: genericComparisonLabel
              ? previousWindow.detectWord
              : timeWindows[1].detectWord || previousWindow.detectWord,
          };
        }
      }
    }

    metricFields = inferConditionBindings(
      conditions,
      metricFields.map((field) => ({ ...field, kind: 'METRIC' })),
    ).map(({ kind, ...field }) => field);
    dimensionFields = inferConditionBindings(
      conditions,
      dimensionFields.map((field) => ({ ...field, kind: 'DIMENSION' })),
    ).map(({ kind, ...field }) => field);
    filterFields = inferConditionBindings(
      conditions,
      filterFields.map((field) => ({ ...field, kind: 'FILTER' })),
    ).map(({ kind, ...field }) => field);
    derivedMetrics = inferConditionBindings(
      conditions,
      derivedMetrics.map((metric) => ({ ...metric, kind: 'DERIVED' })),
    ).map(({ kind, ...metric }) => metric);
    scopeModifiers = inferConditionBindings(
      conditions,
      scopeModifiers.map((modifier) => ({ ...modifier, kind: 'SCOPE' })),
    ).map(({ kind, ...modifier }) => modifier);
    timeWindows = inferConditionBindings(
      conditions,
      timeWindows.map((window) => ({ ...window, kind: 'TIME' })),
    ).map(({ kind, ...window }) => window);
    const scopedApplication = applyMetricScopedFilters(metricFields, filterFields);
    metricFields = scopedApplication.metricFields;
    filterFields = scopedApplication.filterFields;
    metricFields = classifyDerivedInternalMetrics(
      conditions,
      metricFields,
      derivedMetrics,
    );
    const postProcessing = normalizePostProcessing(draft.postProcessing);
    const analysisPipeline = normalizeAnalysisPipeline(draft.analysisPipeline);
    if (
      draft.analysisPipeline
      && typeof draft.analysisPipeline === 'object'
      && !analysisPipeline
    ) {
      issues.push({
        level: 'ERROR',
        code: 'ANALYSIS_PIPELINE_INVALID',
        message: '分析流水线配置无效，必须至少包含一个受支持的通用算子阶段。',
      });
    }
    if (analysisPipeline && normalizedSourceType !== 'BUSINESS_DATASET') {
      issues.push({
        level: 'ERROR',
        code: 'ANALYSIS_PIPELINE_REQUIRES_DATASET',
        message: '通用分析管线只能应用于业务数据集查询。',
      });
    }
    validatePostProcessing({
      postProcessing,
      sourceType: normalizedSourceType,
      metricFields,
      derivedMetrics,
      dimensionFields,
      metricAvailable,
      dimensionAvailable,
      fieldType,
      metricType,
      issues,
    });
    validateAnalysisPipeline({
      question,
      pipeline: analysisPipeline,
      issues,
    });

    const explicitTopN = Number(semanticCompletion.rankLimit)
      || resolveTopN(question)
      || null;
    const requestedLimit = explicitTopN
      || Number(draft.limit)
      || Number(draft.topN)
      || 200;
    const businessDimensionCount = dimensionFields
      .filter((dimension) => dimension.isTime !== true).length;
    const attributionBreakdown = analysisMode.mode === 'ATTRIBUTION'
      && businessDimensionCount >= 2
      && !explicitTopN;
    const crossTrend = !explicitTopN
      && businessDimensionCount >= 1
      && dimensionFields.some((dimension) => dimension.isTime === true)
      && timeWindows.length >= 1;
    const groupedShare = derivedMetrics.some((metric) => (
      metric.type === 'SHARE_OF_TOTAL'
    ));
    const needsCompleteRows = groupedShare || (!explicitTopN && (
      attributionBreakdown
      || businessDimensionCount >= 2
      || crossTrend
      || groupedShare
      || (
        analysisMode.mode === 'ATTRIBUTION'
        && businessDimensionCount >= 1
        && timeWindows.length >= 2
      )
    ));
    const limit = Math.max(
      1,
      Math.min(
        analysisPipeline
          ? 50000
          : needsCompleteRows
            ? Math.max(requestedLimit, 5000)
            : requestedLimit,
        analysisPipeline ? 50000 : needsCompleteRows ? 10000 : 2000,
      ),
    );
    const limitPolicy = {
      reason: analysisPipeline
        ? 'ANALYSIS_PIPELINE'
        : explicitTopN
          ? 'EXPLICIT_TOP_N'
          : needsCompleteRows
            ? 'COMPLETE_RESULT_SET'
            : 'REQUESTED_LIMIT',
      intentionalTopN: explicitTopN,
      requiresCompleteRows: needsCompleteRows,
      finalLimit: explicitTopN && groupedShare ? explicitTopN : null,
      expectedRowDensity: needsCompleteRows ? 'HIGH' : 'NORMAL',
    };
    const requestedCalculationType = String(
      draft.calculation?.type ?? draft.calculationType ?? 'NONE',
    ).toUpperCase();
    const hasOrderedComparisonWindows = [
      'PERIOD_COMPARISON',
    ].includes(requestedCalculationType) && timeWindows.length >= 2;
    const calculation = {
      type: analysisMode.mode === 'ATTRIBUTION' && timeWindows.length >= 2
        ? 'PERIOD_COMPARISON'
        : requestedCalculationType,
      baseWindowIndex: hasOrderedComparisonWindows
        ? 0
        : draft.calculation?.baseWindowIndex
          ?? (analysisMode.mode === 'ATTRIBUTION' ? 0 : null),
      compareWindowIndex: hasOrderedComparisonWindows
        ? 1
        : draft.calculation?.compareWindowIndex
          ?? (analysisMode.mode === 'ATTRIBUTION' ? 1 : null),
      description: String(draft.calculation?.description ?? '').trim(),
    };
    const timeGrain = String(
      timeGrainIntent?.grain
      ?? draft.timeGrain
      ?? dimensionFields.find((dimension) => isDateField(dimension))?.timeGrain
      ?? '',
    ).toUpperCase();
    calculation.timeGrain = TIME_GRAINS.has(timeGrain) ? timeGrain : null;

    const order = (draft.order ?? []).map((item) => {
      const datasetOrder = normalizedSourceType === 'BUSINESS_DATASET';
      let resolved = resolveField(
        item?.field,
        datasetOrder ? datasetFields : availableMetrics,
        datasetOrder ? 'DATASET' : 'METRIC',
      );
      if (!resolved && !datasetOrder) {
        resolved = resolveField(item?.field, availableDimensions, 'DIMENSION');
      }
      return {
        field: canonicalField(
          resolved,
          datasetOrder ? 'DATASET' : (
            availableMetrics.includes(resolved) ? 'METRIC' : 'DIMENSION'
          ),
        ),
        direction: String(item?.direction ?? 'DESC').toUpperCase() === 'ASC'
          ? 'ASC'
          : 'DESC',
      };
    }).filter((item) => item.field);

    const ruleSources = [
      theme.systemPrompt,
      theme.description,
      indicator?.businessCaliber,
      indicator?.description,
      ...(indicator?.metrics ?? []).flatMap((metric) => [
        metric.metricName,
        metric.name,
        metric.description,
      ]),
      ...(indicator?.dimensions ?? []).flatMap((dimension) => [
        dimension.dimensionName,
        dimension.name,
        dimension.description,
      ]),
      ...(datasetFields ?? []).flatMap((field) => [
        field.displayName,
        field.description,
      ]),
    ].filter(Boolean);

    issues.push(...validateConditionBindings(conditions, {
      metricFields,
      derivedMetrics,
      dimensionFields,
      filterFields,
      scopeModifiers,
      timeWindows,
      limit,
      calculation,
      scope,
    }));
    const deterministicIssues = validateDeterministicSignals({
      question,
      metricFields,
      derivedMetrics,
      dimensionFields,
      filterFields,
      availableMetrics: metricAvailable,
      availableDimensions: dimensionAvailable.filter((field) => field.role !== 'METRIC'),
      fieldType,
      timeWindows,
      limit,
      calculation,
      vocabularyResolver,
    });
    const pipelineExemptCodes = new Set([
      'RANKING_DIMENSION_REQUIRED',
      'RANKING_LIMIT_MISMATCH',
      'TIME_GRAIN_NOT_RESOLVED',
      'FILTER_THRESHOLD_NOT_BOUND',
    ]);
    issues.push(...(
      analysisPipeline
        ? deterministicIssues.filter((issue) => !pipelineExemptCodes.has(issue.code))
        : deterministicIssues
    ));
    issues.push(...validateFilterTraceability(
      analysisPipeline
        ? filterFields.filter((filter) => filter.scope !== 'AGGREGATE')
        : filterFields,
      conditions,
      ruleSources,
      bindingText,
    ));
    issues.push(...validateScopeTraceability(
      scopeModifiers,
      ruleSources,
      bindingText,
    ));
    issues.push(...validateBindingSources(bindingText, {
      metricFields,
      dimensionFields,
      filterFields,
      scopeModifiers,
      timeWindows,
    }));
    const registryFields = normalizedSourceType === 'BUSINESS_DATASET'
      ? datasetFields
      : [...availableMetrics, ...availableDimensions];
    const semanticTermRegistry = buildSemanticTermRegistry({
      fields: registryFields,
      indicator,
      theme,
      sourceContext: bindingText,
    });
    const bindingSources = [
      ...metricFields,
      ...dimensionFields,
      ...filterFields,
      ...scopeModifiers,
      ...timeWindows,
    ].map((item) => String(item.sourceText ?? '').trim()).filter(Boolean);
    const conditionSources = conditions
      .map((condition) => String(condition.sourceText ?? '').trim())
      .filter(Boolean);
    const structuralSources = conditions
      .filter((condition) => (
        ['LIMIT', 'COMPARISON', 'CALCULATION'].includes(condition.kind)
        && condition.status !== 'UNRESOLVED'
      ))
      .map((condition) => condition.sourceText)
      .filter(Boolean);
    const nonQuerySources = conditions
      .filter((condition) => (
        condition.kind === 'RESULT_ACTION'
        || (condition.kind === 'OTHER' && condition.status === 'NOT_APPLICABLE')
      ))
      .map((condition) => condition.sourceText)
      .filter(Boolean);
    const coverageReport = buildSemanticCoverageReport({
      question: bindingText,
      sources: [...bindingSources, ...conditionSources],
      structuralSources,
      nonQuerySources,
      registry: semanticTermRegistry,
      skipResidual: Boolean(postProcessing) || Boolean(analysisPipeline),
      isResultActionClause,
    });
    issues.push(...coverageReport.issues);

    if (metricFields.length === 0) {
      issues.push({
        level: 'ERROR',
        code: 'METRIC_REQUIRED',
        message: '查询契约未绑定任何指标字段。',
      });
    }
    if (normalizedSourceType === 'INDICATOR' && !indicator) {
      issues.push({
        level: 'ERROR',
        code: 'INDICATOR_REQUIRED',
        message: '指标查询缺少已确认的指标对象。',
      });
    }
    if (normalizedSourceType === 'BUSINESS_DATASET' && !dataset) {
      issues.push({
        level: 'ERROR',
        code: 'DATASET_REQUIRED',
        message: '业务数据集查询缺少已确认的数据集对象。',
      });
    }

    const coverage = coverageReport.coverage;
    const unresolvedSemanticSpans = coverageReport.unresolvedSpans;

    const mappingProvenance = buildMappingProvenance({
      sourceType: normalizedSourceType,
      metricFields,
      dimensionFields,
      filterFields,
    });
    const semanticResolutions = semanticPolicyApplication.matches
      .filter((item) => item.category === 'METRIC')
      .map((item) => resolveWithPlugins({
        concept: item.concept,
        candidates: metricAvailable,
        policy: theme.semanticPolicy,
      }));
    const fuzzyMappings = [
      ...mappingProvenance.fieldMappings,
      ...mappingProvenance.valueMappings,
    ].filter((mapping) => mapping.mappingMode === 'FUZZY' || mapping.mode === 'FUZZY');
    if (
      fuzzyMappings.length > 0
      && semanticPolicyApplication.policy.policies.allowFuzzyMapping !== true
    ) {
      issues.push({
        level: 'ERROR',
        code: 'SEMANTIC_MAPPING_AMBIGUOUS',
        message: `存在未受语义包允许的模糊映射: ${
          fuzzyMappings.map((mapping) => (
            mapping.requested || mapping.field || mapping.resolved?.join?.('、') || '-'
          )).join('、')
        }；请补充业务语义包规则或改为明确字段。`,
      });
    }
    const semanticBinding = normalizedSourceType === 'BUSINESS_DATASET' && dataset
      ? bindMetricSemantics({ dataset, fields: datasetFields, metrics: metricFields, issues }) : null;
    if (semanticBinding) {
      for (const metric of semanticBinding.metrics.filter(item => item.governedMetric)) {
        const definition = metric.governedMetric;
        for (const window of timeWindows) {
          if (window.dateField && window.dateField !== definition.timeField) issues.push({
            level: 'ERROR', code: 'METRIC_TIME_FIELD_CONFLICT', message: '正式指标的时间字段与查询不一致。',
          });
          window.dateField = definition.timeField;
        }
        if (definition.allowedDimensions) for (const dimension of dimensionFields) {
          if (!dimension.isTime && !definition.allowedDimensions.includes(dimension.field)) issues.push({
            level: 'ERROR', code: 'METRIC_DIMENSION_CONFLICT', message: '维度不在正式指标允许范围内：' + dimension.field,
          });
        }
      }
      semanticBinding.policyVersion = semanticVersion({ systemPrompt: theme.systemPrompt ?? '', semanticPolicy: theme.semanticPolicy ?? {} });
      semanticBinding.permissionVersion = semanticVersion(scope);
      if (theme.semanticPolicy?.policies?.requireGovernedMetrics === true && semanticBinding.metrics.some(metric => metric.status !== 'GOVERNED')) {
        issues.push({ level: 'ERROR', code: 'GOVERNED_METRIC_REQUIRED', message: '当前主题仅允许正式指标，请先登记并绑定 semanticDefinition。' });
      }
    }
    const contract = {
      semanticBinding,
      evidencePurpose: String(draft.evidencePurpose ?? '').trim().slice(0, 500),
      parentContractId: draft.parentContractId ?? null,
      version: 1,
      compilerVersion: CONTRACT_COMPILER_VERSION,
      id: crypto.randomUUID(),
      sourceType: normalizedSourceType,
      question: String(question ?? '').trim(),
      indicatorId: indicator ? String(indicator.id) : null,
      datasetId: dataset ? Number(dataset.id) : null,
      conditions,
      metricFields,
      internalMetrics: metricFields
        .filter((field) => field.internal === true)
        .map((field) => field.outputField || field.field),
      derivedMetrics,
      analysisGoals,
      dimensionFields,
      filterFields,
      scopeModifiers,
      timeWindows,
      timeGrain: calculation.timeGrain,
      limit,
      limitPolicy,
      order,
      calculation,
      postProcessing,
      analysisPipeline,
      provenance: mappingProvenance,
      coverage,
      unresolvedSemanticSpans,
      semanticCoverage: buildSemanticCoverage(
        semanticProfile,
        conditions,
        [
          ...semanticCompletion.added.map((condition) => condition.id),
          ...timeBinding.addedConditions.map((condition) => condition.id),
        ],
        timeBinding.addedWindowExpressions,
      ),
      semanticPolicy: {
        matches: semanticPolicyApplication.matches,
        allowFuzzyMapping: semanticPolicyApplication.policy.policies.allowFuzzyMapping,
      },
      semanticResolutions,
      createdAt: new Date().toISOString(),
      fieldType,
      metricType,
      analysisMode: analysisMode.mode,
      attribution: analysisMode.mode === 'ATTRIBUTION'
        ? {
          comparisonPolicy: 'PROMPT_FIRST_ALIGNED_PREVIOUS_PERIOD',
          requireBreakdown: true,
          clarificationPolicy: 'SINGLE_BATCH_ONLY_IF_RULES_MISSING',
        }
        : null,
    };

    const gatedIssues = attachGateMetadata(issues);
    contract.gateSummary = summarizeGateIssues(gatedIssues);
    return {
      id: contract.id,
      valid: !gatedIssues.some((issue) => issue.level === 'ERROR'),
      issues: gatedIssues,
      contract,
    };
  }

  review(contract, {
    indicator = null,
    dataset = null,
    theme = {},
    scope = {},
  } = {}) {
    const issues = [];
    if (!contract) {
      return {
        valid: false,
        issues: [{
          level: 'ERROR',
          code: 'QUERY_CONTRACT_REQUIRED',
          message: '执行查询前必须先编译查询契约。',
        }],
      };
    }
    if (contract.sourceType === 'INDICATOR' && !indicator) {
      issues.push({
        level: 'ERROR',
        code: 'INDICATOR_REQUIRED',
        message: '执行指标查询前必须确认指标定义。',
      });
    }
    if (contract.sourceType === 'BUSINESS_DATASET' && !dataset) {
      issues.push({
        level: 'ERROR',
        code: 'DATASET_REQUIRED',
        message: '执行业务数据集查询前必须确认数据集定义。',
      });
    }
    if (!SUPPORTED_CALCULATIONS.has(
      String(contract.calculation?.type ?? 'NONE').toUpperCase(),
    )) {
      issues.push({
        level: 'ERROR',
        code: 'CALCULATION_UNSUPPORTED',
        message: '查询契约包含不支持的派生计算。',
      });
    }
    if (
      contract.calculation?.type === 'PERIOD_COMPARISON'
      && (contract.timeWindows ?? []).length < 2
    ) {
      issues.push({
        level: 'ERROR',
        code: 'COMPARISON_WINDOWS_REQUIRED',
        message: '周期对比至少需要两个时间窗口。',
      });
    }
    if (
      contract.analysisMode === 'ATTRIBUTION'
      && !(contract.dimensionFields ?? []).some((dimension) => dimension.isTime !== true)
    ) {
      issues.push({
        level: 'ERROR',
        code: 'ATTRIBUTION_BREAKDOWN_REQUIRED',
        message: '归因查询契约缺少业务拆解维度。',
      });
    }
    if (!scope?.unrestrictedDimensions && scope?.allowedDimensions?.length) {
      const allowed = new Set(scope.allowedDimensions.map(compact));
      for (const dimension of contract.dimensionFields ?? []) {
        if (!allowed.has(compact(dimension.field))) {
          issues.push({
            level: 'ERROR',
            code: 'CONTRACT_DIMENSION_NOT_ALLOWED',
            message: `契约维度不在主题白名单中: ${dimension.field}`,
          });
        }
      }
    }
    const gatedIssues = attachGateMetadata(issues);
    return {
      valid: !gatedIssues.some((issue) => issue.level === 'ERROR'),
      issues: gatedIssues,
      gateSummary: summarizeGateIssues(gatedIssues),
      checkedAt: new Date().toISOString(),
    };
  }
}

export {
  canonicalField,
  isDateField,
  isResultActionClause,
  resolveField,
} from './queryContractResolution.js';
export { splitQuestionClauses } from './semanticCoverage.js';
