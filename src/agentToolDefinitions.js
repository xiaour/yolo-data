// Agent 工具定义：每个工具的名称、描述与 JSON Schema 参数契约。
// 纯声明数据；执行逻辑在 agentToolExecutor.js 与各 resolver 中，
// 启用过滤见 MetricAgentService 的 skillRegistry.filterTools。
import { USER_MEMORY_TOOLS } from './userMemoryTools.js';

export const TOOL_DEFINITIONS = [
  ...USER_MEMORY_TOOLS,
  {
    type: 'function',
    function: {
      name: 'search_indicators',
      description: 'Search indicators that the current user is allowed to access in this theme.',
      parameters: {
        type: 'object',
        properties: {
          keyword: { type: 'string', description: 'Business keywords from the question.' },
          limit: { type: 'integer', minimum: 1, maximum: 20, default: 6 },
        },
        required: ['keyword'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_indicator',
      description: 'Get the metric and dimension definitions of one allowed indicator.',
      parameters: {
        type: 'object',
        properties: {
          indicatorId: { type: 'string', description: 'Indicator source id.' },
        },
        required: ['indicatorId'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'compile_query_contract',
      description: [
        'Compile a traceable query contract before any data query.',
        'The contract must cover every clause in the user question with an explicit condition ledger.',
        'Classify every effective phrase into the analysis taxonomy before compiling: time window, time grain, metric, dimension, filter, scope, ranking, comparison, calculation, trend, attribution and result action.',
        'Platform-owned structural categories are completed deterministically, while business fields and enum mappings must be model-confirmed.',
        'Trend intent is a RESULT_ACTION and must bind a time dimension; monthly, weekly, quarterly, yearly and daily grouping phrases must set the matching timeGrain.',
        'Attribution questions must use two equal-length time windows, PERIOD_COMPARISON and at least one business breakdown dimension; do not ask the user for these defaults when the theme prompt defines them.',
      ].join(' '),
      parameters: {
        type: 'object',
        properties: {
          sourceType: {
            type: 'string',
            enum: ['INDICATOR', 'BUSINESS_DATASET'],
          },
          indicatorId: { type: 'string' },
          datasetId: { type: 'integer' },
          evidencePurpose: { type: 'string', description: 'Why a supplemental query is needed.' },
          parentContractId: { type: 'string', description: 'Previously executed contract in this analysis run.' },
          conditions: {
            type: 'array',
            minItems: 1,
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                sourceText: {
                  type: 'string',
                  description: 'Exact contiguous text from the user question.',
                },
                kind: {
                  type: 'string',
                  enum: [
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
                  ],
                },
                status: {
                  type: 'string',
                  enum: ['RESOLVED', 'UNRESOLVED', 'NOT_APPLICABLE'],
                },
                reason: { type: 'string' },
                ruleSource: { type: 'string' },
              },
              required: ['id', 'sourceText', 'kind', 'status'],
              additionalProperties: false,
            },
          },
          analysisGoals: {
            type: 'array',
            description: [
              'Semantic analysis objectives, independent of SQL and physical execution.',
              'Use COMPOSITION for each group value divided by the total across all groups, BREAKDOWN for grouped values, RANKING for top/bottom analysis, TREND for a time series, PERIOD_COMPARISON for period-over-period analysis, ATTRIBUTION for driver analysis, and MULTI_STAGE for staged qualification or rollups.',
              'The compiler lowers goals into derived metrics and execution constraints, then validates that measures and grouping grain are bound.',
            ].join(' '),
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                type: {
                  type: 'string',
                  enum: [
                    'SUMMARY',
                    'DETAIL',
                    'BREAKDOWN',
                    'COMPOSITION',
                    'RANKING',
                    'TREND',
                    'PERIOD_COMPARISON',
                    'ATTRIBUTION',
                    'MULTI_STAGE',
                  ],
                },
                measure: {
                  type: 'string',
                  description: 'A metricFields field or outputField used by this objective.',
                },
                groupBy: {
                  type: 'array',
                  items: { type: 'string' },
                  description: 'dimensionFields fields that define the analytical grain.',
                },
                outputField: { type: 'string' },
                label: { type: 'string' },
                direction: { type: 'string', enum: ['ASC', 'DESC'] },
                limit: { type: 'integer', minimum: 1, maximum: 2000 },
                conditionIds: {
                  type: 'array',
                  items: { type: 'string' },
                },
                ruleSource: { type: 'string' },
              },
              required: ['id', 'type'],
              additionalProperties: false,
            },
          },
          metricFields: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                field: { type: 'string' },
                outputField: {
                  type: 'string',
                  description: [
                    'Unique result-column name for this metric variant.',
                    'Required when the same base field and aggregator appear under different filter or scope conditions.',
                    'Use stable ASCII identifiers such as oem_sale_amt or total_sku_count.',
                  ].join(' '),
                },
                sourceText: {
                  type: 'string',
                  description: [
                    'Exact metric phrase from the user question.',
                    'For a COUNT metric choose ONE IDENTIFIER field and use COUNT_DISTINCT when the question asks for a distinct entity count; do not submit several identifier fields for the same count.',
                  ].join(' '),
                },
                aggregator: {
                  type: 'string',
                  enum: ['SUM', 'AVG', 'MIN', 'MAX', 'COUNT', 'COUNT_DISTINCT'],
                },
                internal: {
                  type: 'boolean',
                  description: 'Set true for an intermediate denominator or base column that should not be shown directly.',
                },
                conditionIds: {
                  type: 'array',
                  items: { type: 'string' },
                },
              },
              required: ['field', 'sourceText'],
              additionalProperties: false,
            },
          },
          derivedMetrics: {
            type: 'array',
            description: [
              'Optional structured derived metrics compiled by the platform.',
              'Use SHARE_OF_TOTAL for grouped composition share (current row value divided by the sum of that value across all result rows), RATIO for two independently defined measures, GROWTH_RATE for period growth, DIFFERENCE for amount change, PERCENTAGE_POINT for percentage-point change, SUM for additive aggregation, AVERAGE for averages and EXPRESSION for a generic arithmetic tree.',
              'EXPRESSION uses op/left/right/value nodes with FIELD, ADD, SUBTRACT, MULTIPLY, DIVIDE, ABS and NEGATE. FIELD nodes reference confirmed metric fields or earlier derived outputField values.',
              'For a ratio, define both numerator and denominator as metricFields with unique outputField values. The numerator metric includes the applicable FILTER conditionIds; the denominator metric includes the SCOPE conditionIds but excludes the numerator FILTER conditionIds. The platform will calculate each scope separately within the same time window and then apply the derived ratio.',
              'RATIO numerator/denominator must reference metricFields outputField values or exact confirmed field names; do not provide SQL or rendered values.',
            ].join(' '),
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                type: {
                  type: 'string',
                  enum: [
                    'RATIO',
                    'SHARE_OF_TOTAL',
                    'DIFFERENCE',
                    'GROWTH_RATE',
                    'PERCENTAGE_POINT',
                    'SUM',
                    'AVERAGE',
                    'EXPRESSION',
                  ],
                },
                expression: {
                  type: 'object',
                  description: 'Generic arithmetic expression tree for type=EXPRESSION.',
                },
                left: {
                  type: 'object',
                  properties: {
                    field: { type: 'string' },
                    aggregator: {
                      type: 'string',
                      enum: ['SUM', 'AVG', 'MIN', 'MAX', 'COUNT', 'COUNT_DISTINCT'],
                    },
                  },
                  required: ['field'],
                  additionalProperties: false,
                },
                right: {
                  type: 'object',
                  properties: {
                    field: { type: 'string' },
                    aggregator: {
                      type: 'string',
                      enum: ['SUM', 'AVG', 'MIN', 'MAX', 'COUNT', 'COUNT_DISTINCT'],
                    },
                  },
                  required: ['field'],
                  additionalProperties: false,
                },
                numerator: {
                  type: 'string',
                  description: 'metricFields outputField for the ratio numerator.',
                },
                denominator: {
                  type: 'string',
                  description: 'metricFields outputField for the ratio denominator.',
                },
                metric: {
                  type: 'string',
                  description: 'metricFields outputField or exact confirmed field name.',
                },
                secondMetric: {
                  type: 'string',
                  description: 'metricFields outputField or exact confirmed field name.',
                },
                outputField: { type: 'string' },
                outputFormat: {
                  type: 'string',
                  enum: ['NUMBER', 'PERCENT', 'CURRENCY', 'QUANTITY'],
                },
                precision: { type: 'integer', minimum: 0, maximum: 12 },
                conditionIds: {
                  type: 'array',
                  items: { type: 'string' },
                },
                ruleSource: { type: 'string' },
              },
              required: ['name', 'type', 'outputField'],
              additionalProperties: false,
            },
          },
          dimensionFields: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                field: { type: 'string' },
                sourceText: {
                  type: 'string',
                  description: 'Exact dimension or grouping phrase from the user question.',
                },
                timeGrain: {
                  type: 'string',
                  enum: ['DAY', 'WEEK', 'MONTH', 'QUARTER', 'YEAR'],
                },
                ruleSource: {
                  type: 'string',
                  description: 'Theme prompt rule used to derive the dimension, especially for attribution breakdowns.',
                },
                conditionIds: {
                  type: 'array',
                  items: { type: 'string' },
                },
              },
              required: ['field', 'sourceText'],
              additionalProperties: false,
            },
          },
          filterFields: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                field: { type: 'string' },
                operator: {
                  type: 'string',
                  enum: [
                    'IN',
                    'NOT_IN',
                    '=',
                    '!=',
                    '>',
                    '>=',
                    '<',
                    '<=',
                    'LIKE',
                    'BETWEEN',
                  ],
                },
                value: {},
                sourceText: { type: 'string' },
                ruleSource: {
                  type: 'string',
                  description: 'Exact rule text from the theme prompt when the value is mapped.',
                },
                conditionIds: {
                  type: 'array',
                  items: { type: 'string' },
                },
              },
              required: ['field', 'operator', 'value', 'sourceText'],
              additionalProperties: false,
            },
          },
          scopeModifiers: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                sourceText: {
                  type: 'string',
                  description: 'Exact scope phrase from the user question.',
                },
                action: {
                  type: 'string',
                  enum: ['NO_FILTER', 'ALL_SCOPE'],
                },
                ruleSource: { type: 'string' },
                conditionIds: {
                  type: 'array',
                  items: { type: 'string' },
                },
              },
              required: ['sourceText', 'action'],
              additionalProperties: false,
            },
          },
          timeWindows: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                sourceText: {
                  type: 'string',
                  description: 'Exact time expression from the user question.',
                },
                label: { type: 'string' },
                dateMode: { type: 'string', enum: ['RECENT', 'BETWEEN', 'ALL'] },
                unit: { type: 'integer', minimum: 1, maximum: 365 },
                period: {
                  type: 'string',
                  enum: ['DAY', 'WEEK', 'MONTH', 'QUARTER', 'YEAR'],
                },
                startDate: { type: 'string' },
                endDate: { type: 'string' },
                ruleSource: { type: 'string' },
                conditionIds: {
                  type: 'array',
                  items: { type: 'string' },
                },
              },
              required: ['sourceText', 'dateMode'],
              additionalProperties: false,
            },
          },
          timeGrain: {
            type: 'string',
            enum: ['DAY', 'WEEK', 'MONTH', 'QUARTER', 'YEAR'],
          },
          limit: { type: 'integer', minimum: 1, maximum: 2000, default: 200 },
          order: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                field: { type: 'string' },
                direction: { type: 'string', enum: ['ASC', 'DESC'] },
              },
              required: ['field'],
              additionalProperties: false,
            },
          },
          calculation: {
            type: 'object',
            properties: {
              type: {
                type: 'string',
                enum: ['NONE', 'PERIOD_COMPARISON'],
              },
              baseWindowIndex: { type: 'integer', minimum: 0 },
              compareWindowIndex: { type: 'integer', minimum: 0 },
              description: { type: 'string' },
            },
            required: ['type'],
            additionalProperties: false,
          },
          postProcessing: {
            type: 'object',
            description: [
              'Optional dataset-only pipeline for value grouping, period comparison and pivot output.',
              'Use this when a question requires merging category values, calculating a derived comparison such as YoY, or producing a two-level-category pivot table.',
            ].join(' '),
            properties: {
              groupValues: {
                type: 'object',
                properties: {
                  field: { type: 'string' },
                  outputField: { type: 'string' },
                  displayName: { type: 'string' },
                  defaultValue: { type: 'string' },
                  groups: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        name: { type: 'string' },
                        values: {
                          type: 'array',
                          items: { type: 'string' },
                        },
                      },
                      required: ['name', 'values'],
                      additionalProperties: false,
                    },
                  },
                },
                required: ['field', 'outputField', 'groups'],
                additionalProperties: false,
              },
              periodComparison: {
                type: 'object',
                properties: {
                  metric: { type: 'string' },
                  outputField: { type: 'string' },
                  displayName: { type: 'string' },
                  type: { type: 'string', enum: ['RATE', 'DELTA'] },
                  periodField: { type: 'string', default: '__period' },
                  basePeriod: { type: 'string' },
                  comparePeriod: { type: 'string' },
                  rowFields: {
                    type: 'array',
                    items: { type: 'string' },
                  },
                },
                required: ['metric', 'outputField', 'type'],
                additionalProperties: false,
              },
              pivot: {
                type: 'object',
                properties: {
                  rowFields: {
                    type: 'array',
                    items: { type: 'string' },
                  },
                  columnField: { type: 'string' },
                  valueFields: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        field: { type: 'string' },
                        label: { type: 'string' },
                      },
                      required: ['field'],
                      additionalProperties: false,
                    },
                  },
                  includeTotal: { type: 'boolean', default: true },
                  totalLabel: { type: 'string', default: '合计' },
                },
                required: ['rowFields', 'columnField', 'valueFields'],
                additionalProperties: false,
              },
            },
            additionalProperties: false,
          },
          analysisPipeline: {
            type: 'object',
            description: [
              'Optional generic post-query analysis pipeline for BUSINESS_DATASET.',
              'Use it only for multi-pass relationships that a single GROUP BY cannot express, for example intermediate per-row derived calculations, ALL/ANY row qualification, qualification-count rollups, derived sort keys and a final TOP-N limit.',
              'Never use it to hardcode business values. Stage fields must reference fields returned by the dataset definition or outputField values from earlier stages.',
              'The source query must first return the finest required rows and raw fields. The pipeline then applies stages in order and is deterministically executed by the platform.',
            ].join(' '),
            properties: {
              version: { type: 'integer', enum: [1], default: 1 },
              stages: {
                type: 'array',
                minItems: 1,
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'string' },
                    type: {
                      type: 'string',
                      enum: [
                        'BUCKET_FIELD',
                        'DERIVE',
                        'FILTER',
                        'ROLLUP',
                        'SORT',
                        'LIMIT',
                        'SELECT_COLUMNS',
                      ],
                    },
                    sourceField: { type: 'string' },
                    outputField: { type: 'string' },
                    period: {
                      type: 'string',
                      enum: ['DAY', 'WEEK', 'MONTH', 'QUARTER', 'YEAR'],
                    },
                    definitions: {
                      type: 'array',
                      minItems: 1,
                      items: {
                        type: 'object',
                        properties: {
                          name: { type: 'string' },
                          type: {
                            type: 'string',
                            enum: [
                              'RATIO',
                              'DIFFERENCE',
                              'GROWTH_RATE',
                              'PERCENTAGE_POINT',
                              'SUM',
                              'AVERAGE',
                              'EXPRESSION',
                            ],
                          },
                          expression: { type: 'object' },
                          left: { type: 'object' },
                          right: { type: 'object' },
                          outputField: { type: 'string' },
                          outputFormat: {
                            type: 'string',
                            enum: ['NUMBER', 'PERCENT', 'CURRENCY', 'QUANTITY'],
                          },
                          precision: { type: 'integer', minimum: 0, maximum: 12 },
                        },
                        required: ['name', 'type', 'outputField'],
                        additionalProperties: false,
                      },
                    },
                    predicate: {
                      type: 'object',
                      properties: {
                        mode: { type: 'string', enum: ['ALL', 'ANY'] },
                        conditions: {
                          type: 'array',
                          minItems: 1,
                          items: {
                            type: 'object',
                            properties: {
                              field: { type: 'string' },
                              operator: {
                                type: 'string',
                                enum: [
                                  '=',
                                  '!=',
                                  '>',
                                  '>=',
                                  '<',
                                  '<=',
                                  'IN',
                                  'NOT_IN',
                                  'BETWEEN',
                                  'IS_NULL',
                                  'IS_NOT_NULL',
                                ],
                              },
                              value: {},
                            },
                            required: ['field', 'operator'],
                            additionalProperties: false,
                          },
                        },
                      },
                      required: ['mode', 'conditions'],
                      additionalProperties: false,
                    },
                    groupBy: {
                      type: 'array',
                      minItems: 1,
                      items: { type: 'string' },
                    },
                    outputs: {
                      type: 'array',
                      minItems: 1,
                      items: {
                        type: 'object',
                        properties: {
                          type: {
                            type: 'string',
                            enum: [
                              'AGGREGATE',
                              'CONDITIONAL_AGGREGATE',
                              'COUNT_IF',
                            ],
                          },
                          outputField: { type: 'string' },
                          metric: { type: 'string' },
                          aggregator: {
                            type: 'string',
                            enum: [
                              'SUM',
                              'AVG',
                              'MIN',
                              'MAX',
                              'COUNT',
                              'COUNT_DISTINCT',
                            ],
                          },
                          predicate: {
                            type: 'object',
                            properties: {
                              mode: { type: 'string', enum: ['ALL', 'ANY'] },
                              conditions: {
                                type: 'array',
                                minItems: 1,
                                items: {
                                  type: 'object',
                                  properties: {
                                    field: { type: 'string' },
                                    operator: { type: 'string' },
                                    value: {},
                                  },
                                  required: ['field', 'operator'],
                                  additionalProperties: false,
                                },
                              },
                            },
                            required: ['mode', 'conditions'],
                            additionalProperties: false,
                          },
                        },
                        required: ['type', 'outputField'],
                        additionalProperties: false,
                      },
                    },
                    order: {
                      type: 'array',
                      minItems: 1,
                      items: {
                        type: 'object',
                        properties: {
                          field: { type: 'string' },
                          direction: { type: 'string', enum: ['ASC', 'DESC'] },
                        },
                        required: ['field', 'direction'],
                        additionalProperties: false,
                      },
                    },
                    value: { type: 'integer', minimum: 1, maximum: 10000 },
                    fields: {
                      type: 'array',
                      minItems: 1,
                      items: { type: 'string' },
                    },
                  },
                  required: ['type'],
                  additionalProperties: false,
                },
              },
            },
            required: ['stages'],
            additionalProperties: false,
          },
        },
        required: ['sourceType', 'conditions', 'metricFields'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'execute_query_contract',
      description: 'Execute a query contract only after compile_query_contract returned valid=true.',
      parameters: {
        type: 'object',
        properties: {
          contractId: { type: 'string' },
        },
        required: ['contractId'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_business_datasets',
      description: 'List business datasets available to the current user and theme.',
      parameters: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_business_dataset_definition',
      description: 'Read and confirm the semantic fields of a business dataset before querying it.',
      parameters: {
        type: 'object',
        properties: {
          datasetId: { type: 'integer' },
        },
        required: ['datasetId'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_workspace_artifacts',
      description: 'List structured table artifacts in the current session workspace.',
      parameters: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'transform_workspace_artifact',
      description: 'Apply a deterministic transformation to a workspace table artifact.',
      parameters: {
        type: 'object',
        properties: {
          artifactId: { type: 'string' },
          operation: {
            type: 'string',
            enum: [
              'add_summary_row',
              'sort',
              'rename_column',
              'format_column',
              'add_ratio_column',
              'filter_rows',
              'limit_rows',
            ],
          },
          params: { type: 'object' },
        },
        required: ['artifactId', 'operation'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'execute_analysis_code',
      description: [
        'Generate and execute local Python analysis code for complex, custom or multi-step data processing.',
        'Use this for arbitrary value mapping, cross-file comparison, reconciliation, advanced calculations, or producing Excel/CSV/JSON files.',
        'Do not use it to render charts for the answer: the platform renders charts natively from the query result.',
        'Referenced workspace artifacts are copied into input/ and described in input/manifest.json.',
        'The script must use relative paths and write final deliverables into output/.',
        'Network access and process execution are blocked; runtime is isolated per session with a timeout.',
      ].join(' '),
      parameters: {
        type: 'object',
        properties: {
          purpose: {
            type: 'string',
            description: 'Short description of the generated analysis code.',
          },
          language: {
            type: 'string',
            enum: ['python'],
            default: 'python',
          },
          code: {
            type: 'string',
            description: 'Complete Python script. Read inputs under input/ and write outputs under output/.',
          },
          inputArtifactIds: {
            type: 'array',
            items: { type: 'string' },
            description: 'Workspace artifact IDs to materialize as input files.',
          },
          outputFiles: {
            type: 'array',
            items: { type: 'string' },
            description: 'Expected output filenames, for auditing.',
          },
          timeoutSeconds: {
            type: 'integer',
            minimum: 1,
            maximum: 120,
            default: 60,
          },
        },
        required: ['purpose', 'language', 'code', 'inputArtifactIds'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'request_clarification',
      description: [
        'Ask the business user ONE confirmation question when the question truly cannot be answered with the confirmed rules.',
        'Use it instead of writing a clarification in plain text.',
        'Never use it for defaults the theme prompt already defines, nor to restate internal rules, calibers or validations.',
        'Write the question in plain business language in 1-2 sentences, and provide the 2-6 candidate options the user can pick.',
        'An option may carry the field and value it maps to; only do that when the option really is a filter value the platform can execute.',
      ].join(' '),
      parameters: {
        type: 'object',
        properties: {
          question: {
            type: 'string',
            description: 'The single question to confirm, in plain business language.',
          },
          options: {
            type: 'array',
            minItems: 2,
            maxItems: 6,
            items: {
              type: 'object',
              properties: {
                label: { type: 'string', description: 'Option text shown to the user.' },
                field: { type: 'string', description: 'Field the option maps to, when it is a filter value.' },
                value: { type: 'string', description: 'Filter value the option maps to.' },
              },
              required: ['label'],
              additionalProperties: false,
            },
          },
        },
        required: ['question', 'options'],
        additionalProperties: false,
      },
    },
  },
];
