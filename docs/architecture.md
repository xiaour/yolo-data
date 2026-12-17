# YOLO 智能问数平台技术架构与设计

> 阶段版：2026-09-29  
> 对应代码：本仓库根目录
> 文档定位：描述当前已经实现的技术架构，不以目标架构代替现状。

## 0. 执行摘要

当前 YOLO 已经形成一条完整、可审计的企业 DataAgent 主链：

```text
智能体
  -> 多轮上下文
  -> 实时指标或业务数据集发现
  -> 口径确认
  -> Skill 规划前口径审计
  -> 条件账本
  -> 查询契约门禁
  -> 权限强制绑定
  -> 本地指标目录 指标查询或只读数据集查询
  -> Skill 结果验证
  -> 稳定结果、图表和回答
  -> 工作区产物、反馈和审计
```

从架构阶段看，项目已经从“模型自由决定查询参数”的原型形态，进入
“Contract-first、执行层强控、双数据通道、结果可复现”的平台形态。

六个核心架构支点：

1. 本地指标目录 实时指标适配负责统一在线指标语义。
2. Contract-first 编译器负责把自然语言转换为可审计查询边界。
3. Harness 与 Skill Registry 负责智能体化、工具调用和主题能力裁剪。
4. 指标与业务数据集双执行通道覆盖聚合指标和明细宽表分析。
5. 权限、契约、结果锁和数据 Hash 共同保证安全与结果一致。
6. 会话记忆、工作区产物、反馈和审计形成持续运营闭环。

当前阶段的主要短板不在查询功能，而在生产基础设施：SSO、外部事务库、分布式会话锁、
密钥托管、限流、成本预算和语义评测。

## 1. 项目定位

YOLO 是面向企业经营分析场景的智能问数平台，核心目标不是让大模型自由写 SQL，
而是让大模型在企业已经治理好的指标、字段、口径和权限边界内完成受控分析与表达。

平台解决五类问题：

1. 以 本地指标目录 为唯一在线指标体系，实时消费已上线的指标定义和聚合查询能力。
2. 将自然语言问题编译为可审计、可复现、可拦截的查询契约和结构化查询计划。
3. 按主题配置独立智能体，包括提示词、模型、Skills、指标范围和业务数据集范围。
4. 在查询执行层强制落实主题、指标、数据集、行和列级用户权限。
5. 将会话、结果、执行证据和工作区产物持久化，支持多轮追问和结果继续加工。

### 1.1 核心设计原则

| 原则 | 设计含义 |
| --- | --- |
| Contract-first | 模型先提交条件账本和查询契约，门禁通过后才能执行 |
| 模型提议，平台裁决 | 模型负责语义理解和方案生成，时间、权限、字段白名单和最终结果由平台确定 |
| 数据集取数，指标做语义 | 主题绑定业务数据集时由数据集负责最终取数；本地指标目录 负责指标、字段、业务公式和枚举口径确认 |
| 不向模型暴露 SQL | 模型只能提交指标、维度、字段、聚合和过滤语义，SQL 由适配器生成 |
| 权限在执行层生效 | 权限不依赖提示词自觉，强制行级规则会覆盖模型条件 |
| 结果可复现 | 查询契约、查询指纹、数据 Hash 和稳定排序构成结果锁 |
| 证据可追溯 | 条件、规则来源、查询计划、工具调用、耗时和错误均可审计 |
| 业务规则外置 | 业务词映射、公式、枚举归并和默认口径放在版本化主题语义包中，不写入平台核心 |
| 智能体隔离 | 每个主题可独立配置模型、提示词、Skills、指标和数据集 |
| 零构建前端 | 浏览器直接加载 HTML/CSS/ES Modules 和本地 ECharts |

### 1.2 系统边界

#### 平台负责

- 用户、主题、智能体和数据权限管理。
- 本地指标目录 指标目录、指标详情和指标聚合查询的适配。
- Responses API Harness 的工具调用编排。
- 多轮会话记忆、查询契约、查询计划、结果稳定化和工作区产物。
- Doris/MySQL 兼容数据源的注册、字段语义、只读查询和审计。
- 图表推荐、前端展示、反馈闭环和质量运营。

#### 平台不负责

- 不复制或替代 本地指标目录 的指标治理流程。
- 不调用 本地指标目录 Chat BI、Agent 或 本地指标目录 的权限接口。
- 不向模型提供数据库连接、物理表名或任意 SQL 执行能力。
- 当前不承担企业 SSO、分布式调度和多租户物理隔离，这些属于生产化演进项。

### 1.3 外部依赖边界

| 外部系统 | 用途 | 接入方式 |
| --- | --- | --- |
| 指标语义目录 | schemaVersion=1 的单数据集/单度量绑定、字段与维度授权 | `src/indicatorService.js` |
| DeepSeek 或兼容模型 | 工具调用、语义理解、回答表达 | `src/harness.js` |
| Doris/MySQL 兼容库 | 业务数据集明细和宽表查询 | `src/businessDatasets.js` |
| 本地文件系统 | SQLite 数据库、密钥文件、静态资源 | `src/config.js` |

本地指标目录 只开放以下四类指标能力：

- `GET /api/semantic/asset/indicatorType/query`
- `POST /api/semantic/asset/indicator/query`
- `GET /api/semantic/asset/indicator/detail/{id}`
- `POST /api/semantic/query/metric`

## 2. 总体架构

### 2.0 Agent Runtime 上下文与执行契约

YOLO 会话是多轮问数的唯一上下文事实源。每轮先由 YOLO 读取会话消息、任务状态、权限、
主题配置、数据集和长期记忆，生成带版本与修订指纹的 `ContextEnvelope`。Codex thread 只保留
规划连续性，不负责决定问题关系或继承业务条件；每次深度执行都必须以本轮
`ContextEnvelope` 为准，thread 历史与其冲突时以后者为准。

每轮问数和分析默认进入主题隔离的 Codex Runtime 规划，包括简单汇总；Runtime 不可用时明确返回
`503 CODEX_RUNTIME_UNAVAILABLE`，不会静默切换到另一套规划器。YOLO 会话每轮生成
`ContextEnvelope` 并保持上下文主权，Codex thread 只保存规划连续性。会话指令和纯展示类结果操作
由平台直接处理，不触发数据问数规划。主题当前选中的模型配置应用于 Runtime；模型、提示词、Skills、
权限或数据集能力变化时，能力版本变化，旧 Codex thread 映射会失效。

同一 YOLO 会话的查询、恢复和反思共用一把租约锁，并发请求返回 `409 SESSION_BUSY`，避免消息、
工作区产物和任务状态交叉写入。14 个标准阶段沉淀为系统级 `YOLO Data Agent Workflow`
Skill，每轮默认注入 Runtime 规划上下文；它是阶段词汇和按需执行指南，不是要机械跑满的流水线。
运行时仍只激活实际需要的步骤，查询契约、字段权限、只读 SQL 与结果校验始终由平台硬门禁执行。

### 2.1 系统上下文

总体图按三类能力组织：问数主链路（Agent、契约、数据源和结果）、治理与安全（鉴权、限流、Token 预算、提示注入清洗、门禁、审计和代码沙箱）、外部接入与质量（MCP 以及 L1/L2/L3 回归评测）。

```mermaid
flowchart LR
  USER["业务用户"] --> UI["YOLO 浏览器控制台"]
  ADMIN["平台管理员"] --> UI

  UI --> API["Node.js HTTP API"]
  API --> AGENT["DataAgent Orchestrator"]
  API --> CONFIG["平台配置与运维接口"]

  MEMORY["六层记忆上下文\nL0 系统 · L1 组织 · L2 用户\nL3 对话 · L4 工作 · L5 检索"]
  AGENT --> MEMORY
  AGENT --> CONTRACT["契约编译与确定性门禁"]
  AGENT --> SKILL["Skills 与权限"]
  AGENT --> HARNESS["Harness Runtime"]
  CONTRACT --> SOURCES["指标平台 / 业务数据集"]
  AGENT --> OUTPUT["工作区、图表与分析结果"]
  AGENT --> REFLECT["REFLECT 反思与换策略"]
  API --> GOVERNANCE["鉴权、限流、预算、审计与安全防护"]
  API --> MCP["MCP 查询接入"]
  AGENT --> SANDBOX["代码分析沙箱"]
  AGENT --> EVAL["评测与回归"]

  HARNESS --> LLM["Responses API compatible"]
  SOURCES --> EXTERNAL["本地指标目录 / Doris / MySQL / PostgreSQL"]

  API --> DB["SQLite 平台库"]
  AGENT --> DB
  CONFIG --> DB
```

### 2.2 分层架构

```mermaid
flowchart TB
  subgraph EXPERIENCE["体验层"]
    QUERY["开始问数"]
    INDICATORS["指标体系"]
    THEMES["智能体"]
    DATASETS["数据集"]
    PERMISSIONS["数据权限"]
    GROWTH["质量运营"]
    AUDIT["运行审计"]
    SETTINGS["系统设置"]
    ARTIFACTS["工作区产物"]
  end

  subgraph ACCESS["接入层"]
    HTTP["HTTP API"]
    STREAM["NDJSON 执行事件流"]
    STATIC["静态资源服务"]
  end

  subgraph ORCHESTRATION["Agent 编排层"]
    OUTER["MetricAgentService"]
    FLOW["DataAgentWorkflow"]
    HARNESS["Harness Runtime"]
    SKILLS["Skill Registry"]
    CONTEXT["多轮上下文决策"]
  end

  subgraph GOVERNANCE["语义与治理层"]
    INTENT["意图与时间语义"]
    CONTRACT["QueryContractCompiler"]
    PLAN["SemanticCompiler"]
    PERM["Permission Engine"]
    PROVENANCE["结果来源与证据"]
  end

  subgraph EXECUTION["执行适配层"]
    SUPER["本地指标目录indicatorService"]
    BUSINESS["BusinessDatasetService"]
    RESULT["结果稳定化与时间聚合"]
    CHART["图表推荐"]
    WORKSPACE["WorkspaceService"]
  end

  subgraph STORAGE["持久化层"]
    SQLITE["SQLite 平台库"]
    KEYFILE["AES-GCM 密钥文件"]
  end

  EXPERIENCE --> ACCESS
  ACCESS --> ORCHESTRATION
  ORCHESTRATION --> GOVERNANCE
  GOVERNANCE --> EXECUTION
  EXECUTION --> STORAGE
```

### 2.3 运行拓扑

```mermaid
flowchart LR
  BROWSER["浏览器"] -->|HTTP / NDJSON| NODE["YOLO Node.js Process"]
  NODE -->|实时指标目录和查询| S2["本地指标目录"]
  NODE -->|只读 SELECT| DS["Doris / MySQL"]
  NODE -->|Responses API function calling| LLM["Compatible model"]
  NODE -->|节点本地| SQLITE["data/platform.db"]
  NODE -->|数据源密钥| KEY["data/.datasource-key"]
```

当前是单 Node.js 进程架构。SQLite、静态资源和密钥文件均部署在同一节点，
适合快速验证和单机生产。多实例部署时，数据库、会话锁、密钥和审计存储需要外置。

## 3. 模块架构

| 模块 | 核心职责 |
| --- | --- |
| `src/server.js` | HTTP 入口：CORS、traceId 绑定、路由表分发、静态资源回退、NDJSON 流 |
| `src/http/` | 声明式路由表与中间件管线（`router.js`/`middleware.js`/`support.js`）、按域拆分的 `routes/*.js`、由路由表生成的 OpenAPI |
| `src/application.js` | 依赖装配、运行时初始化、本地指标目录 健康检查和数据集引导 |
| `src/agent.js` | Agent 主流程、工具协议、指标/数据集执行、结果锁和审计落库 |
| `src/workflow.js` | 14 个标准阶段定义、Runtime 动态阶段投影和阶段事件 |
| `src/contextEnvelope.js` | 版本化 YOLO 会话上下文、能力版本和 Runtime 间隔轮次投影 |
| `src/sessionExecutionLock.js` | 问数、恢复和反思主链的同会话互斥 |
| `src/harness.js` | Responses API 兼容模型调用；问数 Runtime 不可用时由路由层明确失败 |
| `src/codexHarness.js` | 主题模型隔离的 Codex Runtime、持久规划 thread 和动态工具桥接 |
| `src/queryContractCompiler.js` | 条件账本、字段绑定、时间门禁和业务规则溯源 |
| `src/queryContract.js` | 查询契约、稳定排序、指纹、Hash、确定性摘要和展示格式 |
| `src/querySemantics.js` | LIKE 包含语义、行级过滤与聚合过滤作用域解析 |
| `src/derivedMetrics.js` | 比率、增长率、差额、百分点、求和和均值表达式编译与确定性计算 |
| `src/resultPresentation.js` | 模型展示契约生成、字段白名单校验和确定性渲染；原始值用于计算，契约缩放只用于页面、Markdown、CSV 和 XLSX |
| `src/queryIntent.js` | 通用意图、时间粒度、上下文模式和数据集查询意图 |
| `src/timeSemantics.js` | 自然语言时间解析、业务 T-1、显式年份、多时间窗口 |
| `src/timeAggregation.js` | 日结果到周、月、季度、年的确定性聚合 |
| `src/semanticCompiler.js` | 指标和数据集查询计划编译、白名单校验、证据生成 |
| `src/permissions.js` | 主题、指标、数据集、行级和列级权限求值 |
| `src/indicatorService.js` | 本地指标目录 指标适配器、服务令牌交换和接口兼容 |
| `src/businessDatasets.js` | 数据源、字段扫描、数据集注册、只读 SQL 编译和执行 |
| `src/semanticValues.js` | 从字段说明和主题提示词初始化枚举值域，执行精确、别名和高置信模糊映射 |
| `src/semanticDomain.js` | 值域来源分级、字段策略、快照状态、多来源合并和权限 Scope 签名 |
| `src/semanticPolicy.js` | 主题业务语义包规范化、别名与排除条件匹配、公式和过滤自动补全 |
| `src/businessLexicon.js` | 平台默认词表与主题词表覆盖的读取、归并和词表转正则，模块内不含业务词 |
| `src/themePresentationRules.js` | 解析主题提示词中的 `presentation` 声明块，生成字段级展示规则 |
| `src/themeSemanticRules.js` | 解析主题提示词中的 `semantics` 声明块，生成业务语义包并与库内配置合并 |
| `src/presentationFallbacks.js` | 在线元数据、主题声明和模型推断之间的展示契约兜底合并 |
| `src/datasetProfiler.js` | 数据集字段画像组件，按词表提示提议角色、聚合方式和默认时间条件 |
| `src/metricResolver.js` | 指标候选生成、多策略相似度评分、唯一性裁决和歧义阻断 |
| `src/resultAnalyst.js` | 查询结果的合计、TopN、趋势、异常点和结构化结果分析 |
| `src/analysisPluginRegistry.js` | 语义解析、结果分析、契约门禁和结果验证插件的统一注册与执行 |
| `src/analysisSemantics.js` | 领域无关的数据分析条件分类，如时间、排名、趋势、拆解和归因 |
| `src/fastQueryPath.js` | 每轮默认加载的系统级问数规划 Skill 与 14 阶段参考词汇 |
| `src/runtimeCache.js` | 指标目录、指标详情、业务枚举、展示证据和模型展示契约的 TTL 运行时缓存 |
| `src/memory.js` | 会话、消息和模型上下文读写，并在上下文中注入用户长期记忆 |
| `src/userMemory.js` | 长期记忆文档、追加式笔记与版本快照的存储层（作用域、去重、启用状态、回滚） |
| `src/userMemoryDistiller.js` | 长期记忆写入侧：会话结束后的旁路抽取、整体重写式合并与超长正文压缩，无模型时退化为只追加 |
| `src/userMemoryMaintenance.js` | 长期记忆后台巡检调度：周期性找出待合并/待压缩的作用域并调用 distiller 自动整理 |
| `src/userMemoryTools.js` | `search_user_memory` 工具定义与处理器：常驻摘要、按需检索正文 |
| `src/workspace.js` | 多类型产物、血缘、派生结果和 CSV/JSON/XLSX 导出 |
| `src/processArtifacts.js` | 把产出可读数据表的工作环节落成过程文件（数据行、血缘与步数上限） |
| `src/artifactCapabilities.js` | 产物粒度、指标、维度、时间范围和派生字段能力清单，以及复用或最小重查决策 |
| `src/codeExecution.js` | 生成式 Python 代码执行、输入产物物化和成功文件输出回收；默认使用独立容器，隔离配置见 `src/codeSandbox.js` |
| `src/skillAdapter.js` | 标准 `SKILL.md` 扫描、YAML Frontmatter 解析、阶段识别和按需正文抽取 |
| `src/skills.js` | 内外部 Skill 注册、主题启用、工具裁剪、规划前审计和结果验证 |
| `src/chart.js` | 根据行列结构、问题和偏好推荐图表 |
| `src/feedback.js` | 用户反馈、纠错样例和知识缺口回流 |
| `src/growth.js` | 知识缺口采集、处置和统计 |
| `src/llmAudit.js` | 模型、Prompt 摘要、Token、耗时和错误审计 |
| `src/datasourceCrypto.js` | 数据源密码和主题模型密钥的 AES-256-GCM 加解密 |
| `src/database.js` | SQLite Schema、Repository、索引和统计 |
| `public/app.js` | 前端入口，仅加载核心运行时并启动应用 |
| `public/js/core/runtime.js` | 前端全局状态、API/NDJSON 客户端、组件 UI、动态模块加载器和 Hash 路由 |
| `public/js/pages/query.js` | 开始问数、会话、流式执行、工作区抽屉、语义解析和 ECharts |
| `public/js/pages/indicators.js` | 指标体系页面 |
| `public/js/pages/models.js` | 模型管理页面，统一维护模型连接、密钥来源、运行参数和默认模型（与智能体共用入口） |
| `public/js/pages/themes.js` | 智能体列表和完整编辑页（侧栏入口，页内含模型管理标签） |
| `public/js/pages/admin.js` | 数据集、数据源和数据权限页面 |
| `public/js/pages/growth.js` | 质量运营页面 |
| `public/js/pages/audit.js` | 运行审计页面 |
| `public/js/pages/settings.js` | 系统设置页面，可动态启停 本地指标目录 指标模块 |
| `public/js/pages/guide.js` | 使用引导页面与首登 spotlight 分步引导 |
| `public/js/pages/help.js` | 帮助中心（搜索、分类、文章视图），内容来自 `public/docs/help/` |
| `public/js/components/sectionTabs.js` | 侧栏合并入口（使用引导/帮助中心、智能体/模型管理）的页内标签条 |
| `public/js/components/table.js` | 共享结果表格组件 |
| `public/markdown.js` | 安全的 Markdown 渲染 |
| `public/onboarding.css` | 使用引导 / 帮助中心样式，作用域限定在 `.onboarding-page` 与 `.onb-*` |

### 3.0.1 前端模块与路由

前端继续保持零构建、浏览器原生 ES Modules 模式。`public/app.js` 只负责启动；全局状态、
API 客户端、弹层、自定义下拉框、运行状态和路由适配器集中在 `public/js/core/runtime.js`。
页面通过动态 `import()` 加载，使初次打开问数工作台时不需要同步下载指标、主题、权限、
质量运营和审计页面的全部实现。

路由由 History API 和静态资源回退共同提供：

```text
/               开始问数
/indicators     指标体系
/models         模型管理
/themes         智能体
/themes/new     新建智能体
/themes/{id}    编辑指定智能体
/datasets       数据集
/permissions    数据权限
/growth         质量运营
/audit          运行审计
/settings       系统设置
/guide          使用引导
/help           帮助中心
```

两组入口在侧栏各自只占一项，页内通过 `components/sectionTabs.js` 的标签条切换，
被合并的路由仍可直接深链访问：

- 「帮助中心」= `/help`（帮助中心）+ `/guide`（使用引导，标签在前）
- 「智能体」= `/themes`（含主题编辑页）+ `/models`（模型管理，标签在后）

分析员看不到模型管理标签，因此该入口对分析员只呈现智能体。

页面模块只依赖核心运行时导出的共享状态和工具函数；共享结果表格从 `components/table.js`
按需导入。页面内部仍可进一步按会话、执行详情、图表和表单拆分，但路由边界已经独立。

展示层不允许从字段名、结果量级或 formatted 文本中反推单位。模型只输出结构化的
`PresentationContract`，包括字段、类型、单位、展示缩放、XLSX 缩放、小数位和可选前后缀；
确定性渲染器负责生成聊天表格、页面、CSV 和 XLSX 的最终值。模型不可用或契约非法时保持
原始格式，不回退到平台正则或量级猜测。

查询执行层明确区分两类过滤：`ROW` 作用于明细字段并进入 SQL `WHERE`；
`AGGREGATE` 作用于 SUM、AVG、COUNT 等聚合结果并进入 `HAVING` 或派生结果过滤。
自然语言中的“包含/名称包含”会规范化为 LIKE `%value%`，避免缺少通配符导致空结果。

复杂比率和增长率不由模型直接计算。模型提交 `derivedMetrics` 表达式，平台校验基础指标、
公式类型和精度后生成结果列。当前支持 `RATIO`、`GROWTH_RATE`、`DIFFERENCE`、
`PERCENTAGE_POINT`、`SUM` 和 `AVERAGE`。

工作区产物带能力清单。追问优先复用已有快照；只有快照缺少必要基础字段时，才执行最小范围
新查询并生成新的 `QUERY_RESULT`，旧快照不会被覆盖。

澄清结果返回结构化选项和推荐项，前端通过 `optionId` 继续执行，避免推荐口径再次经过自由
文本解析。流式问数支持客户端取消，并通过请求关闭信号中止正在进行的模型调用。

### 3.0 Gate Registry 与规则分层

`src/gateRegistry.js` 集中登记门禁元数据、工作流阶段、代码归属、阻塞级别和 Skill 是否允许
绕过。具体检查逻辑仍由各领域模块执行，避免把所有规则堆进一个万能校验器。

| 阶段 | 规则层 | 主要门禁 | 代码归属 | Skill 可绕过 |
| --- | --- | --- | --- | --- |
| INTENT | 上下文 | `CONTEXT-001` 独立问题不继承旧条件 | `queryIntent.js` | 否 |
| INTENT | 产物 | `ARTIFACT-001` 产物优先、缺能力时受控重查 | `artifactCapabilities.js` | 否 |
| INTENT | 交互 | `CLARIFY-001` 返回推荐项和 `optionId` | `agent.js` | 否 |
| SKILL_AUDIT | 指导 | `SKILL-001` 提供审计和检查清单 | `skillAdapter.js`、`skills.js` | 是 |
| SEMANTIC_DISCOVERY | 语义 | `SEMANTIC-001` 实时指标和数据集发现 | `indicatorService.js`、`businessDatasets.js` | 否 |
| SEMANTIC_CONFIRM | 语义 | `SEMANTIC-002` 指标或字段口径确认 | `agent.js` | 否 |
| PLAN | 契约 | `CONTRACT-001` 条件账本完整覆盖 | `queryContractCompiler.js` | 否 |
| PLAN | 契约 | `CONTRACT-002` 字段映射和数据源白名单 | `queryContractCompiler.js` | 否 |
| PLAN | 时间 | `CONTRACT-003` 时间窗口和粒度绑定 | `queryContractCompiler.js` | 否 |
| PLAN | 计算 | `CONTRACT-004` 派生指标结构化表达式 | `derivedMetrics.js` | 否 |
| PLAN | 口径 | `CONTRACT-005` 含税、未税、金额、数量、比率一致 | `queryContractCompiler.js` | 否 |
| PLAN | 过滤 | `CONTRACT-006` 聚合阈值必须绑定 | `queryContractCompiler.js` | 否 |
| PLAN | 追溯 | `CONTRACT-007` 过滤和范围来源可追溯 | `queryContractCompiler.js` | 否 |
| VALIDATE | 安全 | `PERMISSION-001` 行、列、指标和数据集权限 | `permissions.js` | 否 |
| VALIDATE | 来源 | `SOURCE-001` 业务数据集优先取数 | `agent.js` | 否 |
| EXECUTE | SQL | `SQL-001` 区分 WHERE 和 HAVING | `businessDatasets.js` | 否 |
| EXECUTE | SQL | `SQL-002` LIKE 包含语义规范化 | `querySemantics.js` | 否 |
| EXECUTE | SQL | `SQL-003` 时间粒度在 SQL 层分组 | `businessDatasets.js` | 否 |
| EXECUTE | SQL | `SQL-004` 只读 SQL 边界 | `businessDatasets.js` | 否 |
| RESULT_VALIDATION | 结果 | `SQL-005` 截断和行数限制标记 | `businessDatasets.js`、`agent.js` | 否 |
| RESULT_VALIDATION | 结果 | `RESULT-001` 粒度、合计、比率和权限验证 | `agent.js`、结果验证 Skill | 是 |
| ANALYZE | 展示 | `PRESENT-001` 模型展示契约和确定性渲染 | `resultPresentation.js` | 否 |
| RESPOND | 交互 | `CANCEL-001` 取消信号传递到模型调用 | `harness.js`、`server.js` | 否 |

硬门禁不写入 Skill，原因是 Skill 是模型指导层，存在忽略、选择或解析失败的可能。Skill 可以
提供业务语义、分析方法和检查建议，但不能替代字段白名单、权限、公式编译、SQL 过滤作用域
和结果验证。

契约编译返回的每个 issue 会附带 `gateId`、`gatePhase`、`gateLayer`、`gateOwner` 和
`blocking`。工作流阶段同时暴露该阶段注册的 `gateIds`，用于执行详情和运行审计。

### 3.1 Skill Adapter/Registry

Skill 适配层把外部公开 Skill 和平台内建 Skill 统一到同一套主题能力模型中：

```text
AGENT_SKILL_DIRECTORIES
  -> 递归发现 SKILL.md
  -> 解析 YAML Frontmatter
  -> 推断 PRE_PLAN / PLAN / POST_EXECUTE 阶段
  -> 写入 skills 表并保留来源、Hash 和正文
  -> 管理员在智能体中按主题启用
  -> Agent 规划前注入审计规则
  -> Agent 生成回答前执行确定性结果验证
```

关键边界：

1. 外部 Skill 正文不整体注入 Prompt，只在对应阶段按标题和关键词抽取有限片段。
2. 外部 Skill 默认不自动启用，必须通过主题配置显式绑定。
3. 注册表只负责执行约束和检查清单，不替代查询契约、权限和 Doris/本地指标目录 适配层。
4. `PRE_PLAN` 阶段用于数据含义、粒度、时间和来源审计；`POST_EXECUTE` 阶段用于结果来源、契约、时间范围、行数和结论证据验证。

### 3.2 主题业务语义包

平台核心不保存业务术语。每个智能体独立维护版本化 `semanticPolicy`：

```json
{
  "metrics": [
    {
      "concept": "业务指标",
      "aliases": ["业务口语", "业务简称"],
      "excludeWhen": ["更具体的口径词"],
      "priority": 100,
      "target": {
        "type": "FORMULA",
        "outputField": "metric_output",
        "outputFormat": "PERCENT",
        "expression": {
          "op": "DIVIDE",
          "left": {
            "op": "SUBTRACT",
            "left": { "field": "a" },
            "right": { "field": "b" }
          },
          "right": {
            "op": "ABS",
            "value": { "field": "a" }
          }
        }
      }
    }
  ],
  "dimensions": [],
  "filters": [],
  "enumGroups": [],
  "policies": {
    "ambiguity": "CLARIFY",
    "allowFuzzyMapping": false
  }
}
```

职责边界：

| 层级 | 职责 |
| --- | --- |
| 平台核心 | 通用语法、时间、契约、权限、执行、结果和审计，不识别业务名词 |
| 主题语义包 | 指标别名、排除条件、公式、维度、枚举、过滤和歧义策略 |
| 大模型解析器 | 对问题做结构化分类，并提出映射、候选和证据 |
| 确定性裁决器 | 只接受语义包、字段元数据或唯一枚举支持的映射，无依据时澄清或报告能力缺口 |

语义包命中时优先于模型自由判断。复杂公式通过 `EXPRESSION` 算术树执行，平台核心不需要
理解“毛利、成本、贡献”等业务概念。未命中语义包且没有唯一元数据依据时，平台不会回退到
相似字段猜测，而会返回 `SEMANTIC_MAPPING_AMBIGUOUS` 或 `SEMANTIC_CATEGORY_NOT_BOUND`。
管理员不再需要手工填写结构化表单：语义包的内容直接写在主题提示词的 ```semantics 代码块里，
按行声明，平台在读取主题时解析并与数据库里保存的语义包合并（同名的以提示词为准）：

```semantics
指标: 毛利额, 毛利 = 含税销售额 - 含税成本额
指标: 客户数 = 客户编码:COUNT_DISTINCT
维度: 大区, 区域 -> 销售大区名称
过滤: 日配业务 -> 业务类型名称 = 日配业务
枚举组: 大福利 -> 业务类型名称 = 福利业务, 福利小店, BBC
```

每行 `<类型>: <内容>`，类型支持 指标/维度/过滤/枚举组；逗号分隔的多个名称中第一个是业务词，
其余是别名；指标公式支持 `+ - * /` 和括号，单字段写成 `字段:聚合方式`。写错的行会在保存主题时
返回 400 并指出具体行，不会静默丢弃。规则由提示词承载后不会写回数据库，避免同一份规则存两处。
`src/themeSemanticRules.js` 只做通用解析，不内置任何业务词。

### 3.3 业务词表

代码里不写死业务词。字段名、枚举值、度量词、税口径前缀、维度同义词、维度枚举和字段画像
提示等全部放在词表里，由两条来源合并而成：

| 来源 | 位置 | 说明 |
| --- | --- | --- |
| 平台默认 | `platform_settings` 的 `business.lexicon`（首次启动由 `config/bootstrap/default.json` 的 `businessLexicon` 初始化） | 平台级默认词表，管理员可改 |
| 主题覆盖 | `semanticPolicy.lexicon` | 该主题追加或覆盖的术语，优先级高于平台默认 |

词表结构（键名固定，取值全部是数据）：

```json
{
  "metricTerms": [],
  "identifierPatterns": [],
  "rateTerms": [],
  "taxPrefixes": { "all": [], "excluded": [] },
  "dimensionAliases": { "<维度字段>": [] },
  "dimensionValues": { "<维度字段>": [] },
  "dimensionFallback": [],
  "enumFieldTerms": [],
  "ignoredValues": [],
  "profileHints": {
    "identifier": { "wholeWord": true, "terms": [] },
    "rate": { "terms": [] },
    "average": { "terms": [] },
    "stock": { "terms": [] },
    "count": { "terms": [] },
    "extreme": { "terms": [] },
    "metric": { "terms": [] },
    "time": { "terms": [] }
  }
}
```

`src/businessLexicon.js` 只做读取、归并和词表转正则，不内置任何业务词；查询语义、指标检索、
字段画像、维度识别和结果表述都从这里取值。词表未命中时平台不会猜测，而是保留原始结果或
返回澄清。

#### 3.3.1 业务词禁入生产代码（开发规范）

生产运行时代码只允许出现通用平台语言，不允许出现任何租户、行业、组织或商品相关的具体业务词。
本规范适用于 `src/**` 与 `public/js/**`，并由 `npm run lint` 的 `NO-BUSINESS-VOCAB`
规则强制执行；违规构建直接失败。

禁止硬编码的内容包括：

- 具体区域、组织、渠道、门店、行业、商品、客户分层等名称及其示例值。
- 具体指标词、口径词、税口径、业务分组和业务枚举值。
- 以某个业务词为前提的 `if`、正则、占位符、提示词示例或界面默认文案。

允许的业务词来源只有：

| 场景 | 唯一来源 |
| --- | --- |
| 检索、识别、画像、结果表述 | `businessLexicon` 或主题 `semanticPolicy.lexicon` |
| 指标公式、维度别名、枚举归并、默认口径 | 主题提示词的 `semantics` 块 |
| 展示单位、精度与字段格式 | 主题提示词的 `presentation` 块 |
| 界面开场问题与示例 | 主题配置或后端 `/suggestions`，界面只渲染结果 |
| 自动化测试与评测样品 | `tests/**`、`eval/**`，不得被生产模块反向依赖 |

新增业务语义时，先补词表或主题语义包，再以通用逻辑消费；不得新增针对具体业务词的代码分支。
文档中的业务示例仅用于解释格式，不构成运行时默认值。

### 3.4 展示规范

展示口径（金额单位、精度、比率口径）同样不写在代码里。主题提示词中声明机器可读块即可：

````markdown
```presentation
{
  "amount": { "unit": "万元", "decimals": 0, "match": ["<业务字段命中词>"] },
  "percent": { "decimals": 1, "match": ["<业务字段命中词>"] },
  "fields": { "<字段名>": "amount" }
}
```
````

`match` 与 `fields` 里的业务词由主题给出；`src/themePresentationRules.js` 只负责通用解析与
投影。在线指标元数据的优先级仍高于主题声明，模型推断只作为最后兜底。

## 4. 数据模型

### 4.1 关系图

```mermaid
erDiagram
  APP_USERS ||--o{ USER_THEME_GRANTS : receives
  THEMES ||--o{ USER_THEME_GRANTS : grants
  APP_USERS ||--o{ USER_INDICATOR_GRANTS : receives
  APP_USERS ||--o{ USER_DATASET_GRANTS : receives
  THEMES ||--o{ THEME_SKILLS : enables
  SKILLS ||--o{ THEME_SKILLS : assigned

  APP_USERS ||--o{ ROW_POLICIES : owns
  APP_USERS ||--o{ COLUMN_POLICIES : owns

  DATA_SOURCES ||--o{ BUSINESS_DATASETS : hosts
  BUSINESS_DATASETS ||--o{ DATASET_FIELDS : contains
  BUSINESS_DATASETS ||--o{ DATASET_QUERY_LOGS : audits

  APP_USERS ||--o{ CHAT_SESSIONS : owns
  THEMES ||--o{ CHAT_SESSIONS : scopes
  CHAT_SESSIONS ||--o{ CHAT_MESSAGES : contains
  CHAT_SESSIONS ||--o| WORKSPACES : owns
  WORKSPACES ||--o{ WORKSPACE_ARTIFACTS : contains
  WORKSPACE_ARTIFACTS ||--o{ ARTIFACT_VERSIONS : versions
  CHAT_MESSAGES ||--o| WORKSPACE_ARTIFACTS : produces

  APP_USERS ||--o{ QUERY_PLANS : runs
  THEMES ||--o{ QUERY_PLANS : scopes
  APP_USERS ||--o{ QA_FEEDBACK : submits
  APP_USERS ||--o{ AUDIT_LOGS : acts
  APP_USERS ||--o{ LLM_CALL_LOGS : calls
```

### 4.2 存储职责

| 存储域 | 主要表 | 说明 |
| --- | --- | --- |
| 用户与主题 | `app_users`、`themes`、`user_theme_grants` | 用户、智能体和主题授权 |
| 指标权限 | `user_indicator_grants` | 用户显式指标白名单 |
| Skill | `skills`、`theme_skills` | 内置能力与智能体启用关系 |
| 数据集 | `data_sources`、`business_datasets`、`dataset_fields`、`user_dataset_grants` | 数据源、字段语义和授权 |
| 主题默认值域 | `theme_semantic_value_domains` | 按智能体隔离的枚举规范值、别名、来源和初始化时间 |
| 值域治理 | `semantic_value_snapshots`、`semantic_value_snapshot_items`、`semantic_value_overrides`、`semantic_value_refresh_jobs`、`semantic_value_audit_logs` | 来源、版本、完整性、人工覆盖、刷新任务和审计 |
| 数据权限 | `row_policies`、`column_policies` | 强制行过滤和列隐藏/脱敏 |
| 会话记忆 | `chat_sessions`、`chat_messages` | 用户级多轮会话与结构化回答（短期上下文） |
| 长期记忆 | `user_memory_documents`、`user_memory_notes`、`user_memory_versions` | 按「用户 × 作用域」一份 Markdown 手册、追加式笔记与可回滚版本；摘要注入上下文，正文按需检索 |
| 工作区 | `workspaces`、`workspace_artifacts`、`artifact_versions` | 结果产物、每个数据环节的过程文件、变换和版本 |
| 查询治理 | `query_plans` | 契约、计划、校验结果和执行证据 |
| 质量闭环 | `qa_feedback`、`knowledge_gaps` | 用户反馈和知识缺口 |
| 审计 | `audit_logs`、`llm_call_logs`、`dataset_query_logs` | 业务操作、模型调用和数据集查询审计 |
| 指标兼容层 | `indicator_cache`、`indicator_types` | 历史兼容表；在线指标以 本地指标目录 实时读取为准 |

## 5. DataAgent 标准工作流

14 个标准阶段已沉淀为默认加载的系统级 Workflow Skill。它们是 Runtime 可选的规划词汇，而非固定
串行流水线。问数和分析由 Codex Runtime 规划；平台将实际 Runtime 计划与受控工具事件合并，按事件
序号向前端推送。未开始的未来计划项不显示为“进行中”或“已完成”。

```mermaid
flowchart LR
  R["每轮 Codex Runtime 规划"] --> S["Workflow Skill 按需选阶段"]
  S --> K["YOLO 受控工具 / Gate / 查询契约"]
  K --> P["按事件序号投影真实进度并保留审计"]
```

### 5.1 各阶段输入输出

| 阶段 | 输入 | 输出 | 失败处理 |
| --- | --- | --- | --- |
| `INTENT` | 当前问题、会话历史、主题 | 上下文模式、补齐后的完整问题 | 无主题权限时终止 |
| `SKILL_AUDIT` | 主题 Skill、问题、字段范围 | 数据含义、粒度、时间和来源检查 | 注入口径审计证据 |
| `SEMANTIC_RESOLVE` | 主题语义包、实时指标、字段元数据 | 指标候选、分数、证据和裁决 | 无候选或歧义时阻断 |
| `SEMANTIC_DISCOVERY` | 业务词、主题范围、用户权限 | 候选指标或数据集 | 无候选时记录知识缺口 |
| `SEMANTIC_CONFIRM` | 指标 ID 或数据集 ID | 实时指标定义、维度、字段口径 | 未确认时禁止执行 |
| `PLAN` | 条件账本、口径确认结果 | 查询契约和结构化计划 | 返回门禁问题供模型修正 |
| `VALIDATE` | 查询计划、权限 Scope | 校验结果、行级权限绑定 | ERROR 阻断执行 |
| `EXECUTE` | 冻结契约、执行适配器 | 稳定结果、Query Fingerprint、Data Hash | 首次有效结果锁定 |
| `RESULT_ANALYST` | 锁定结果、主题分析插件 | 合计、TopN、趋势、异常和业务判断 | 百分比列不求和 |
| `ANALYSIS_CODE` | 锁定结果快照、分析方法 Skill | 生成分析代码、沙箱执行、契约化产物 | 契约校验不通过则回退重写，不发布结论 |
| `RESULT_VALIDATION` | 结果证据、Skill 结果验证规则 | 校验状态、检查项、证据 | ERROR 阻断或 WARN 标记 |
| `ANALYZE` | 行列结构、问题、图表偏好 | 图表配置、确定性摘要 | 无结果不伪造数据 |
| `RESPOND` | 锁定结果、模型表达、证据 | 助手消息、工作区产物、审计记录 | 数值仍以锁定结果为准 |

### 5.2 Runtime 规划与确定性执行边界

所有数据问题均由 Codex Runtime 规划，包括简单汇总；不再保留绕过 Runtime 的语义快车道。Runtime 可规划为一次契约调用，也可为复杂分析逐步取证。两种情况下，查询都必须由 YOLO 工具编译为契约，并通过相同的服务端字段、语义版本、行列权限、只读和结果校验。

Codex Runtime 未配置、不可用或启动失败时，平台返回明确运行时错误，不静默切换到 RuleBasedHarness 或旧的确定性问数规划路径。会话指令和纯展示层图表调整属于平台操作，不进行数据问数规划；图表调整只复用已锁定的结果。

14 阶段说明保存在 `src/systemSkills/yolo-data-workflow/SKILL.md`，由平台每轮默认注入。它指导 Runtime 按问题选择最短充分路径，不强制执行完整阶段列表。Runtime 计划状态不等于执行证据：实际完成状态以 Codex 计划事件和 YOLO 工具事件为准。

前端显示一条按事件序号排序的时间线。Codex 的未来待执行计划不预先显示为已完成项；工具结果与运行时计划按真实到达顺序合并。查询契约 ID、查询指纹、数据哈希、阶段和工具动作保留在步骤审计展开区；模型私有推理文本不进入该时间线。

运行时缓存是短 TTL 的加速层，不改变“指标和数据集实时读取”的边界：

| 缓存 | 默认 TTL | 失效依据 |
| --- | --- | --- |
| 本地指标目录 指标目录 | 60 秒 | 实时目录按 TTL 刷新，不复制为本地指标主数据 |
| 本地指标目录 指标详情 | 120 秒 | 指标 ID 隔离，权限过滤仍在缓存之外执行 |
| 业务枚举初始化 | 5 分钟 | 同时包含主题提示词、值域配置和数据表 Schema 指纹，表结构变化会改变缓存键 |
| 本地指标目录 展示证据 | 60 秒 | 指标、指标字段、维度、过滤、时间窗口和行数共同组成缓存键 |
| 模型展示契约 | 30 分钟 | 提示词、字段 Schema、在线模板、格式化样例和结果量级特征共同组成缓存键 |

业务枚举仍以 `theme_semantic_value_domains` 为持久初始化结果，问数路径优先复用已保存值域；
只有持久记录确实来自 `SOURCE_VALUES` 时才跳过源库读取，描述或提示词推导出的局部值域会继续补齐真实枚举；
“刷新默认口径值域”管理动作仍会重新访问源系统，不会把持久值域误当成强制实时查询。

### 5.3 执行后反思与换策略重规划（REFLECT）

`REFLECT` 是 14 个标准阶段之一，仅在本轮需要执行后反思时激活，由 `src/reflection.js` 落地。
它跑三检决定答案是收下还是换策略重跑：

| 检查 | 含义 | 实现 | 是否触发重规划 |
| --- | --- | --- | --- |
| ① 答其所问 | 有数据却拒答/歉意式推诿 | 确定性拒答识别 | 是（高置信） |
| ② 数字自洽 | 回答头条数值与锁定结果量级是否一致 | 确定性数量级比对（单位换算后的兜底） | 否（仅记录，防单位歧义误伤） |
| ③ 是否需换策略 | 回答是否切题、与数据一致、换策略是否更优 | LLM-as-Judge | 是（Judge 判 `needsReplan`） |

关键设计约束（守住平台命根）：

- **Judge 只做“要不要重规划”的判否决策，绝不参与编造数字**；所有数字仍来自确定性查询路径。
- Judge 通过 `createHarnessJudge` 复用 Harness 的低层 `chat`（单轮、无工具、无 `executeTool`），
  因此是一次无副作用的调用，绝不会重跑智能体的取数工具或污染运行态。无可用模型（`local-rule`）时
  自动退化为仅确定性检查（`degraded`），不触发重规划。
- **重规划 = 从 `INTENT` 全链路重跑**，预算 `reflection.maxReplan`（默认 2，环境变量
  `REFLECTION_MAX_REPLAN` 可调 0–3；`REFLECTION_ENABLED=false` 可整体关闭）。重跑复用同一会话、
  不重复追加用户消息；只有最终收下的尝试才落库/发 `result`+`done` 事件，中间尝试只返回供回路判断的
  `answer`。反思结论写入 `answer.reflection` 与 `REFLECT` 阶段证据。
- 因为 ② 只是启发式兜底、且重规划由 Judge 驱动，单测里的确定性路径不会因单位/量级歧义被误触发重跑，
  “同一问题→同一结果”的确定性与结果锁不被破坏。

配套的可量化评测（`scripts/run-eval.mjs`，`GET /api/eval` 看板）把“95% 准确率”变成三层回归指标：
`L1` 契约级（门禁）、`L2` 结果级（`eval/resultSim.mjs` 在夹具表上模拟聚合校验行数/列/总额）、
`L3` 答案级（LLM-as-Judge 反思；Judge 缺失、调用失败或返回无法解析时均标记 `judgePending`）。基线按 level 记录于
`eval/baseline.json`，看板展示通过率、门禁分布与回归 diff。

评测报告中的 `passed` / `passRate` / `overall.accuracy` 仍表示夹具断言符合预期的比例，
不是 Judge 判定通过率；例如正确识别出数字错误的负向夹具也算通过。
L3 每例和 level `totals` 新增 `judgeAttempted`（实际发起调用，包括异常）和
`judgeCompleted`（取得可解析且未降级的判定，包括负向判定）；每例为布尔值，汇总为数量。
有效判定要求 `answersQuestion`、`consistentWithData`、`needsReplan` 三项均为 JSON 布尔值；
缺项或使用字符串等其他类型均降级并保留待判定状态，不触发 Judge 策略重规划；独立的数字检查和有数据拒答检查仍生效。
这里的“完成”沿用生产反思解析器的接受规则；`reason`、`hint` 仍为可选说明，额外属性不影响判定。
无数据而跳过策略检查的用例不计为尝试、完成或待判定。`judgePending` 表示仍需有效判定的降级用例。
兼容旧报告消费者，`judgeAvailable` 和 `totals.judgeRan` 保留原有 `reflection.judgeUsed` 语义：
返回坏 JSON 仍计入，调用抛异常不计入，因此它们不能表示有效判定已完成。看板使用 `judgeCompleted`。

## 6. 端到端问数时序

```mermaid
sequenceDiagram
  autonumber
  participant UI as 开始问数
  participant API as HTTP API
  participant AGENT as MetricAgentService
  participant MEM as SessionMemoryStore
  participant PERM as Permission Engine
  participant S2 as 本地指标目录
  participant LLM as Harness Runtime
  participant GATE as QueryContractCompiler
  participant WS as WorkspaceService
  participant DB as SQLite

  UI->>API: POST /api/chat/query/stream
  API->>AGENT: answer(question, session, user, theme)
  AGENT->>DB: 校验用户、主题和会话归属
  AGENT->>MEM: 读取最近会话消息
  AGENT->>PERM: resolveAccessScope
  PERM-->>AGENT: 指标、数据集、行权限、列权限

  AGENT->>S2: 实时读取指标目录
  S2-->>AGENT: 可访问指标候选
  AGENT->>LLM: 系统提示词、历史、Skill、工具定义

  LLM->>S2: search_indicators / get_indicator
  S2-->>LLM: 指标口径与维度
  LLM->>GATE: compile_query_contract
  GATE-->>LLM: valid=false + issues 或 valid=true + contract
  LLM->>AGENT: execute_query_contract(contractId)

  AGENT->>PERM: 行级规则覆盖同字段过滤条件
  AGENT->>S2: 语义指标聚合查询
  S2-->>AGENT: 查询结果
  AGENT->>AGENT: 列级权限、稳定排序、指纹、Hash
  AGENT->>AGENT: 时间聚合、图表推荐、确定性摘要
  AGENT->>WS: 创建结果产物 v1
  WS->>DB: 保存 workspace_artifact 和 artifact_version

  AGENT->>DB: 保存用户消息、助手消息、查询计划、审计
  AGENT-->>API: workflow/process/result/done 事件
  API-->>UI: NDJSON 流
  UI->>UI: 渲染回答、图表、执行详情和产物链接
```

## 7. Contract-first 查询契约

### 7.1 契约编译工作流

```mermaid
flowchart TD
  Q["用户问题"] --> C["拆分为条件账本"]
  C --> K{"条件类型"}

  K -->|METRIC| MB["绑定指标字段"]
  K -->|DIMENSION| DB["绑定维度或时间维度"]
  K -->|FILTER| FB["绑定过滤字段和值"]
  K -->|SCOPE| SB["绑定全量范围规则"]
  K -->|TIME| TB["绑定时间窗口"]
  K -->|LIMIT| LB["绑定排名和行数"]
  K -->|COMPARISON| CB["绑定同比或环比周期"]
  K -->|CALCULATION| CALC["校验计算能力"]
  K -->|RESULT_ACTION| RA["归一化为展示动作"]

  MB --> MERGE["形成冻结契约"]
  DB --> MERGE
  FB --> MERGE
  SB --> MERGE
  TB --> MERGE
  LB --> MERGE
  CB --> MERGE
  CALC --> MERGE
  RA --> MERGE

  MERGE --> G1["问题片段覆盖检查"]
  G1 --> G2["字段白名单检查"]
  G2 --> G3["时间粒度检查"]
  G3 --> G4["排名维度检查"]
  G4 --> G5["业务规则溯源检查"]
  G5 --> G6["金额、数量、税率、比率一致性检查"]
  G6 --> VALID{"存在 ERROR"}
  VALID -->|是| RETRY["返回 issues，模型修正契约"]
  RETRY --> C
  VALID -->|否| FREEZE["冻结 contractId"]
  FREEZE --> EXEC["允许 execute_query_contract"]
```

### 7.2 契约解决的问题

- 防止只查总量却声称完成了维度拆解。
- 防止过滤条件、业务标签和枚举映射被静默忽略。
- 防止“趋势”被误判为需要计算列。
- 防止“每个月、每个星期、每季度”等分组表达丢失时间粒度。
- 防止排名问题没有业务维度或 `limit` 不一致。
- 防止模型自行改变时间范围、权限条件或最终结果。
- 防止模型自由选择指标定义之外的字段。

### 7.3 结果来源标记

| 来源 | 含义 | 用户提示 |
| --- | --- | --- |
| `INDICATOR_LIBRARY` | 来自 本地指标目录 已确认指标定义 | 指标库口径 |
| `DATASET_EXACT` | 精确匹配业务数据集字段 | 数据集字段精确匹配 |
| `DATASET_ALIAS` | 通过字段显示名或登记别名匹配 | 数据集字段语义匹配 |
| `LLM_FUZZY` | 模型模糊匹配到数据集字段 | 黄色警示并要求复核 |

### 7.4 归因模式与澄清预算

平台在契约编译前确定性识别本轮分析模式：

| 模式 | 识别条件 | 执行要求 |
| --- | --- | --- |
| `METRIC_QUERY` | 普通指标查询 | 按指标、维度、时间、过滤执行 |
| `TREND` | 趋势、走势 | 绑定时间维度和时间粒度 |
| `ATTRIBUTION` | 原因、归因、驱动因素、上升还是下滑 | 两个等长时间窗口、周期对比、至少一个业务拆解维度 |

归因模式遵循以下规则：

1. 不先询问用户对比基准和拆解维度。
2. 优先读取主题提示词中的归因公式、同期规则和候选维度。
3. 用户没有指定对比期时，平台按“本期同天数上期”自动生成对齐窗口。
4. 当前周期未结束时，右边界统一截断到业务 T-1。
5. 归因维度不在用户原话中时，绑定到问题中的“原因/归因”短语，并由主题提示词提供规则依据。
6. 归因维度必须在同一冻结契约中声明；首次有效结果锁定后，模型不能改写成总量回答或覆盖结果。

澄清策略由历史中的连续澄清消息计数控制：

- 普通问题最多允许 2 次连续澄清。
- 归因问题最多允许 1 次，并且必须一次性列出全部阻塞项。
- 归因问题达到澄清上限后，平台会阻止再次输出“请补充、请确认、请指定”等反问。

### 7.5 默认口径值域

在指标或数据集口径确认阶段，平台会执行一次默认值域初始化：

```mermaid
flowchart LR
  META["本地指标目录 字段说明 / 数据集字段注释"] --> EXTRACT["提取短枚举候选"]
  PROMPT["主题提示词映射规则"] --> EXTRACT
  EXTRACT --> DOMAIN["规范值 + 别名 + 来源"]
  DOMAIN --> STORE["theme_semantic_value_domains"]
  DOMAIN --> CONTEXT["get_indicator / get_business_dataset_definition"]
  CONTEXT --> FILTER["过滤值映射"]
  FILTER --> EXACT["规范值精确匹配"]
  FILTER --> ALIAS["别名匹配"]
  FILTER --> FUZZY["唯一高置信近似匹配"]
  FILTER --> CANDIDATE["候选值：仅保留相似度达标的近邻"]
  CANDIDATE --> CHOICE["结构化澄清：本轮只问选哪个值"]
  FILTER --> BLOCK["歧义或无匹配时阻断"]
```

约束：

- 每个智能体独立保存值域配置和值域数据，其他智能体的初始化、别名和字段开关不会自动继承。
- 管理员可在智能体中选择性启用字段；新发现字段默认关闭，只有显式启用并刷新后才参与默认口径检查。
- 已上线版本的历史共享值域会在启动时执行一次性迁移，按主题指标和数据集范围归属到对应智能体。
- 只从明确的枚举字段名、短枚举描述、引号内代码和短提示词映射句提取，避免把说明性句子误识别成枚举值。
- 字段元数据没有值清单时，指标维度调用 本地指标目录 `POST /api/semantic/dimension/queryDimValue`，业务数据集字段使用受限的 `SELECT DISTINCT` 补齐。
- 每个字段只接受长度合理的短候选值，最多保留 200 个值。
- 字段无有效值域时会清理历史残留，防止旧值继续参与匹配。
- 精确值和已登记别名直接映射为规范值。
- 近似值只有在单一候选且置信度达标时才自动映射，结果来源标记为模糊匹配。
- 多个候选同时接近、没有候选或值域不足时，契约门禁阻断执行，不进行猜测。
- 对外展示的候选只保留相似度达标的近邻值，低相似度枚举不进候选列表，澄清里不出现噪声选项。
- 候选值存在时本轮只允许问「选哪个值」：平台用候选值生成结构化选项（`optionId` 形如
  `filter-value:<字段>=<值>`），并覆盖同一轮里模型抛出的其它口径反问；用户选定后，
  该选项被展开成已确认的过滤条件注入下一轮，其余阻塞项在值确定后再处理。
- 值域无法覆盖的阻塞项（如实体字段二选一）由模型通过 `request_clarification` 工具提交：
  只传一句业务问题和 2 至 6 个重点候选项，平台统一渲染成可点选选项；选项带 `field`+`value`
  时按已确认过滤条件处理（同 `filter-value:`），否则作为一次普通选择回传（`choice:`）。
  澄清预算耗尽时该工具直接报错，模型必须按已有信息执行或报告能力缺口。

### 7.6 生成式代码执行

复杂或非标准的数据处理不再完全依赖平台内置算子。Harness 可以调用
`execute_analysis_code`，生成 Python 代码并在独立的 Docker/Podman 容器中执行。容器只挂载本轮输入和输出，缺少容器环境时明确失败，不自动回退到宿主机 Python。配置与验收见 [代码执行隔离](code-sandbox.md)。

```mermaid
flowchart LR
  ARTIFACT["工作区产物"] --> MATERIALIZE["物化到 input/"]
  MODEL["大模型生成 Python 代码"] --> SANDBOX["本轮独立容器"]
  MATERIALIZE --> SANDBOX
  SANDBOX --> OUTPUT["output/ 文件"]
  OUTPUT --> FILEARTIFACT["工作区文件产物"]
  FILEARTIFACT --> DOWNLOAD["XLSX / CSV / JSON 下载"]
```

适用场景包括复杂归并、跨文件核对、精确计算、数据差异比较、文件格式转换和图表文件生成。
执行器限制网络和进程能力、危险模块、越界路径、超时时间、单文件大小和总输出大小。
该实现是**受限执行环境（deterrence only）**，不是安全边界：预置护栏与用户代码在同一个解释器进程里，
重新赋值 `builtins` 即可摘除，因此它只防误操作（越界路径、整盘遍历、误用进程/网络能力），
**不防恶意代码**。多租户或不可信输入场景必须替换为独立低权用户 + 容器/seccomp 的代码执行服务。

### 7.7 代码驱动分析与分析结果契约

归因、结构拆解、量价分解这类"分析方法"**不在平台核心里实现**。
平台保持通用 Agent 形态：`ANALYSIS_CODE` 阶段由大模型生成 Python 分析代码，
在沙箱内作用于已锁定的结果快照，产出机器可校验的契约化结果。

```mermaid
flowchart LR
  SNAP["锁定的 QUERY_RESULT 快照"] --> MAT["物化到 input/ (csv + json + manifest)"]
  MAT --> CODE["大模型生成 Python 分析代码"]
  CODE --> RUN["沙箱执行"]
  RUN --> OUT["output/analysis.json"]
  OUT --> VAL["平台复算契约与自报断言"]
  VAL -->|通过| ART["分析产物进入回答与证据"]
  VAL -->|不通过| FIX["回传 issues，模型改代码重跑"]
  FIX --> CODE
```

平台侧职责边界：

| 关注点 | 归属 |
| --- | --- |
| 用什么方法分解（加法 / 乘法 / 加权 / 层级） | 模型 + Skill，平台不内置 |
| 结果产物的形状 | 平台契约（`src/analysisContract.js`，文件 `output/analysis.json`） |
| 断言是否成立（可加性、份额归一、变化量自洽） | 平台确定性复算，不依赖模型自觉 |
| 业务词、公式、枚举、默认口径 | 主题语义包，禁止写死在分析代码里 |

契约校验规则（`ANALYSIS-002`）：

- `ADDITIVE`：各行指定字段之和必须精确等于总计指定字段（默认 `Σcontribution = totals.delta`）。
- `SHARE_SUM`：各行 `share` 之和必须等于 `scale`。
- `DELTA_CONSISTENT`：每行 `delta` 必须等于 `current - base`。
- `totals.delta` 必须等于 `current - base`；禁止 `NaN` / `Infinity`。
- 未登记的断言只告警不阻断；声明了但算错的断言一律拒绝整轮结果。

设计含义：**平台不解释"归因"是什么，只验证模型自报的等式是否成立。**
这样新增一种分析方法不需要改平台代码，只需要补 Skill 指引与评测用例。

## 8. 指标执行链

```mermaid
flowchart LR
  LIVE["实时读取 本地指标目录 指标目录"] --> FILTER["主题范围 + 用户指标白名单"]
  FILTER --> SEARCH["search_indicators"]
  SEARCH --> DETAIL["get_indicator"]
  DETAIL --> CONTRACT["compile_query_contract"]
  CONTRACT --> GATE["能力门禁"]
  GATE --> EXEC["execute_query_contract"]
  EXEC --> POLICY["行级权限覆盖"]
  POLICY --> ADAPTER["本地指标目录indicatorService"]
  ADAPTER --> COLUMN["列级隐藏或脱敏"]
  COLUMN --> STABLE["稳定排序 + 指纹 + Data Hash"]
  STABLE --> LOCK["首个有效结果锁定"]
  LOCK --> OUTPUT["回答 / 图表 / 工作区产物"]
```

关键机制：

- 在线指标目录是事实来源，不依赖平台内指标快照。
- `query_indicator` 不作为模型可见的底层工具，而是 `execute_query_contract` 的内部执行适配器。
- 首次返回有效聚合结果后立即锁定，后续模型重试不会覆盖已锁定结果。
- 查询指纹由冻结契约生成，保证相同契约可复现。
- 数据 Hash 基于稳定列顺序和稳定行顺序生成，用于识别结果变化。

## 9. 时间语义与分组

时间处理分为解析、聚合和展示三层：

| 层级 | 能力 |
| --- | --- |
| 时间解析 | 显式日期、月份、年份、本月、上月、最近 N 天、业务 T-1、多时间窗口 |
| 分组粒度 | `DAY`、`WEEK`、`MONTH`、`QUARTER`、`YEAR` |
| 结果聚合 | 本地指标目录 或数据集返回的细粒度日期结果按目标粒度确定性聚合 |
| 展示格式 | 月显示 `YYYY-MM`，季度显示 `YYYY-Qn`，年显示 `YYYY`，日显示 `YYYY-MM-DD` |

对“本月、本季度、本年度”等未结束周期，右边界按业务 T-1 截止。月度趋势中的最后一个月
如果未完整，会在确定性摘要中标记为“未完整月”，避免把月初数据误读为全月下降。

## 10. 业务数据集执行链

```mermaid
flowchart TD
  DS["注册数据源"] --> CRYPTO["AES-256-GCM 加密密码"]
  CRYPTO --> TEST["连接测试"]
  TEST --> SCAN["扫描数据库、表和字段"]
  SCAN --> SEM["识别 TIME / DIMENSION / METRIC / IDENTIFIER"]
  SEM --> REGISTER["注册业务数据集"]
  REGISTER --> GRANT["用户数据集授权"]

  GRANT --> LIST["list_business_datasets"]
  LIST --> DEFINITION["get_business_dataset_definition"]
  DEFINITION --> DCONTRACT["compile_query_contract"]
  DCONTRACT --> DVALID["字段、聚合、过滤和权限校验"]
  DVALID --> SQL["受控 SELECT Builder"]
  SQL --> DORIS["Doris / MySQL"]
  DORIS --> SECURE["行级和列级权限"]
  SECURE --> EVIDENCE["证据、产物和查询审计"]
```

安全约束：

- 密码只以密文落库，密钥来自 `.datasource-key` 或 `DATASOURCE_SECRET_KEY`。
- 模型只能提交数据集 ID、字段业务名、聚合方式、过滤条件、时间范围和排序。
- 原始 SQL 只能由 `BusinessDatasetService` 构造。
- 只允许只读 `SELECT`，禁止 SQL 片段、DDL、DML 和多语句。
- 字段必须已登记并启用，聚合和过滤操作符必须属于字段白名单。
- 默认最多返回 1000 行；未指定日期的宽表默认使用最新业务日期，并限制最近 30 天。
- 数据集查询会写入 `dataset_query_logs`，同时进入 Agent 执行证据。

## 11. 多轮会话与上下文决策

```mermaid
flowchart TD
  L5["L5 元记忆与检索\n确定性检索/命中账本"] --> INJECT["编排记忆注入"]
  L0["L0 系统提示词"] --> INJECT
  L1["L1 共享组织记忆"] --> INJECT
  L2["L2 长期用户记忆\n语义 + 程序"] --> INJECT
  H["L3 对话滑动窗口"] --> INJECT
  L4["L4 临时工作记忆\n槽位/子目标/半成契约"] --> INJECT
  INJECT --> HARNESS["注入 Harness"]
  Q["当前问题"] --> MODE{"上下文模式"}

  MODE -->|首轮| NEW["NEW_TOPIC"]
  MODE -->|依赖上一轮条件、槽位或结果操作| FOLLOW["FOLLOW_UP"]
  MODE -->|完整且独立的数据问题| INDEP["INDEPENDENT"]

  NEW --> R1["使用当前问题"]
  FOLLOW --> R2["只继承与当前追问直接相关的条件"]
  INDEP --> R3["不自动继承上一轮查询参数"]

  INJECT --> R1
  INJECT --> R2
  INJECT --> R3

  ART["工作区 artifact"] --> INJECT
  R2 --> RESOLVE["补齐后的 resolvedQuestion"]
  R1 --> RESOLVE
  R3 --> RESOLVE
  RESOLVE --> AGENT["进入 Agent 与契约编译"]
```

上下文设计有两个独立维度：

- **历史可见性**：历史消息始终进入模型上下文，用于理解称呼、指代、偏好和前序澄清。
- **查询继承性**：只有 `FOLLOW_UP` 才继承上一轮查询参数；`INDEPENDENT` 不会机械拼接旧条件。

工作区 artifact 也会作为会话上下文注入。对于显式引用或结果加工类追问，平台进入
artifact-first 模式，移除重新取数工具，智能体只能基于查询快照执行排序、筛选、汇总、
校验、图表、代码加工和导出；只有用户明确要求刷新、重新查询或现有快照缺少数据时，
才允许生成新的查询快照。

## 12. 工作区产物生命周期

```mermaid
stateDiagram-v2
  [*] --> QUERY_RESULT
  [*] --> PROCESS_STEP: 产出可读数据表的环节
  QUERY_RESULT --> LINKED: 绑定 assistant messageId
  PROCESS_STEP --> LINKED: 绑定 assistant messageId
  LINKED --> VIEW: 查看查询快照
  LINKED --> EXPORT: 导出 CSV / JSON / XLSX
  LINKED --> DERIVED: 排序、汇总、筛选、改名、格式化
  LINKED --> CODE: 生成 Python 分析代码
  CODE --> FILE: 回写 Excel / CSV / JSON / 图表
  DERIVED --> LINKED
  FILE --> LINKED
```

产物能力：

- 每个会话最多对应一个工作区。
- 每个有效查询形成独立 `QUERY_RESULT` 快照；同查询指纹复用同一快照，不同查询分别留存。
- 只有产出可读数据表的环节形成 `PROCESS_STEP` 过程文件，内容为数据行 + 人话元信息（环节、耗时、行数、
  上游产物），并按执行顺序编号，供用户逐步追踪核查；单次运行最多 60 份，单份最多 200 行，超出部分标记截断。
  环节参数、目录、契约、原始 JSON 等用户无法直接读懂的技术载荷一律不落盘，只在会话过程面板中保留文字说明。
- 过程文件只服务人工核查，不进入模型上下文，避免挤占可复用结果的召回位置。
- 代码运行形成 `CODE` artifact，输出文件形成 `FILE` artifact，派生变换形成新的
  `DERIVED_RESULT`，不覆盖源数据。
- Artifact 保存问题、来源、上游 artifact、查询指纹、数据 Hash、行数、列数和样例。
- Artifact-first 追问只使用已有快照，避免同一业务问题多次取数造成结果漂移。
- 对话回答中出现轻量“查看本次产出”链接，点击后打开工作区并定位对应产物。

### 12.1 本地上传文件（问数结合本地文件算数）

- 用户在问数输入框上方上传本地文件（CSV / XLS / XLSX），形成一对产物：`FILE`（原始文件，来源标注 `UPLOAD`）与派生
  `TABLE`（解析表，来源标注 `UPLOAD_FILE`，带 `derivedFromArtifactId` 血缘），并落一份
  `PROCESS_STEP` 过程文件记录编码、分隔符、行数、列数与字段角色建议。
- XLSX 由 YOLO 侧自研读取器解析（ZIP + sharedStrings + 日期样式还原），不依赖沙箱内的
  pandas/openpyxl。ZIP 索引以 EOCD 定位的**中央目录**为准，因为 Excel 写出的工作簿普遍使用
  data descriptor（本地头长度为 0），只读本地头会误判成空归档；条目按需解压，并对单条与
  整体解压体积设上限防压缩炸弹。旧版二进制 `.xls` 只保存原文并提示另存为 xlsx/csv，不做内容猜测。
- 解析只做通用格式判断（编码探测、分隔符、表头、列类型），业务字段语义仍由业务词表与
  `datasetProfiler` 给出，代码内不写死任何业务规则。
- 上传文件随会话工作区注入模型上下文；`execute_analysis_code` 可直接把原始文件或解析表复制为
  `input/` 输入，因此跨来源算数不需要新增工具。
- 提问附件：前端把待提交的文件随提问一起发送，服务端在 `src/chatAttachments.js` 里按
  「当前用户 + 当前会话 + `FILE` 产物」三重校验后，先把附件列表写入该条用户消息的
  `result_json`，再把产物 `message_id` 绑定到这条用户消息，因此提问气泡可以回显本轮引用了哪些
  文件，刷新会话后依然可追溯。不在白名单内的产物 ID 会被忽略而不是报错。
- 上传内容属于用户自有数据：仅当前会话可见、不跨用户共享，上传与拒绝都写审计；单文件与单会话
  均有体积/数量配额，二进制与伪装容器在落库前拦截，文本导出对公式前缀做转义。

## 13. 权限架构

```mermaid
flowchart TD
  REQ["用户请求"] --> AUTH{"用户与主题匹配"}
  AUTH -->|无权限| DENY["拒绝访问"]
  AUTH -->|通过| THEME["主题授权"]

  THEME --> IND["主题指标范围"]
  IND --> UIND["用户指标白名单"]
  UIND --> DIM["主题维度白名单"]
  DIM --> ROW["绑定强制行级规则"]
  ROW --> EXEC["执行查询"]
  EXEC --> COL["列级隐藏或脱敏"]
  COL --> AUDIT["写审计并返回"]
```

### 13.1 有效指标集合

```text
有效指标 =
  本地指标目录 实时指标
  ∩ 主题指标范围
  ∩ 用户显式指标白名单
  ∩ 主题关联的指标模型范围
```

### 13.2 权限层级

| 层级 | 控制方式 |
| --- | --- |
| 身份 | 当前开发模式使用 `x-user-id`，生产应替换为 SSO 会话 |
| 主题 | `user_theme_grants.can_query` |
| 指标 | `theme.indicator_ids + user_indicator_grants` |
| 数据集 | `user_dataset_grants` |
| 维度 | `theme.allowed_dimensions` 与指标实时维度取交集 |
| 行级 | `row_policies` 强制覆盖模型同字段条件 |
| 列级 | `column_policies` 执行 `HIDE` 或 `MASK` |
| 操作 | `can_manage` 与管理员角色控制配置管理 |

权限判断全部位于执行层，不依赖模型是否遵守系统提示词。

## 14. 可视化与结果表达

### 14.1 图表推荐

| 数据形态 | 图表 |
| --- | --- |
| 单行数值结果 | KPI 指标卡 |
| 无数值列 | 表格 |
| 无数值维度但多个指标 | 柱状图 |
| 一个时间维度 | 折线图 |
| 时间维度 + 一个分类维度 | 多序列折线图 |
| 两个分类维度 | 分组柱状图 |
| 构成、占比、分布且分类不超过 10 | 饼图 |
| 其他单一分类维度 | 柱状图 |

### 14.2 回答结构

每条助手回答由以下层次组成：

1. 模型或平台生成的业务结论。
2. 指标库或数据集来源标记。
3. KPI、图表或明细数据。
4. 可折叠查询明细。
5. 轻量“查看本次产出”入口。
6. 可折叠 DataAgent 工作流与工具执行详情。
7. 语义解析、反馈和查询指纹操作。

## 15. 流式执行与证据体系

问数主接口支持 NDJSON 流：

- `run_started`
- `runtime_selected`
- `workflow_stage`
- `process_step`
- `warning`
- `execution_selected`
- `contract_compiled`
- `workspace_updated`
- `result`
- `done`

前端据此实时更新执行详情，但不会在每次事件更新时刷新整个会话，避免闪烁。
最终回答使用 `final`，流结束使用 `stream_done`。

审计与证据包括：

| 证据 | 内容 |
| --- | --- |
| 查询计划 | 指标、维度、过滤、时间、权限和适配器 |
| 条件账本 | 每条用户条件的来源、状态、原因和规则引用 |
| 查询契约 | 冻结字段、时间粒度、排序、限制和来源标记 |
| 工具调用 | Skill、工具名、参数摘要、结果摘要和耗时 |
| 数据结果 | 稳定列顺序、稳定行顺序、Query Fingerprint 和 Data Hash |
| LLM 调用 | 模型、Prompt 摘要、Token、延迟和错误 |
| 业务审计 | 问数、同步、权限变更、数据集查询和产物变换 |

## 16. API 体系

### 16.1 运行时与配置

| API | 用途 |
| --- | --- |
| `GET /api/health` | 平台、本地指标目录 和 LLM 运行状态 |
| `GET /api/bootstrap` | 当前用户、主题、Skills 和平台配置 |
| `GET/POST/PUT/DELETE /api/themes` | 智能体管理 |
| `PUT /api/themes/{id}/prompt` | 单智能体提示词管理 |
| `GET /api/skills` | Skill 目录 |
| `GET /api/users`、`/api/users/{id}/permissions` | 用户和数据权限 |

### 16.2 指标与数据集

| API | 用途 |
| --- | --- |
| `GET /api/indicators` | 实时指标目录 |
| `GET /api/indicators/{id}/detail` | 实时指标详情 |
| `POST /api/indicators/sync` | 触发 本地指标目录 健康与指标同步检查 |
| `GET/POST /api/data-sources` | 数据源管理 |
| `POST /api/data-sources/{id}/test` | 数据源连接测试 |
| `GET /api/data-sources/{id}/{databases|tables|columns}` | 元数据扫描 |
| `GET/POST /api/business-datasets` | 业务数据集管理 |
| `POST /api/business-datasets/{id}/sync` | 字段同步 |
| `GET /api/business-datasets/{id}/{fields|sample}` | 字段和抽样 |
| `GET /api/dataset-query-logs` | 数据集查询审计 |

### 16.3 会话、工作区与反馈

| API | 用途 |
| --- | --- |
| `POST /api/chat/query` | 同步问数 |
| `POST /api/chat/query/stream` | 流式问数 |
| `GET/POST /api/chat/sessions` | 会话列表和新建会话 |
| `GET /api/chat/sessions/{id}/messages` | 会话消息 |
| `DELETE /api/chat/sessions/{id}` | 删除会话 |
| `GET /api/workspaces` | 当前会话工作区 |
| `GET /api/workspaces/{id}/artifacts` | 工作区产物 |
| `GET /api/artifacts/{id}` | 产物详情 |
| `POST /api/artifacts/{id}/transform` | 产物变换 |
| `GET /api/artifacts/{id}/download` | CSV/JSON/XLSX 导出 |
| `POST /api/feedback` | 用户反馈 |
| `GET /api/knowledge-gaps` | 知识缺口 |
| `GET /api/query-plans/{id}` | 查询计划和证据 |
| `GET /api/llm-logs`、`GET /api/audit` | LLM 和业务审计 |

## 17. 技术特点

### 17.1 可替换性

- Harness 统一为 `run({ messages, tools, executeTool })`，可替换 DeepSeek、内部 Harness 或其他模型。
- indicatorService 统一为指标目录、详情和查询契约，可替换 本地指标目录 或内部指标平台。
- 业务数据集和指标体系使用同一 Contract-first 主链。
- 前端无构建步骤，静态文件可独立部署。

### 17.2 确定性

- 查询契约冻结后才执行。
- 时间、权限、字段和最终聚合由平台计算。
- 结果经过稳定排序和 Hash。
- 首次有效结果锁定，防止模型重复工具调用导致结果漂移。
- 大模型负责表达，数值和明细以锁定结果为准。

### 17.3 安全与治理

- 不向模型暴露 SQL。
- 数据集查询只允许 SELECT Builder。
- 行级策略强制覆盖模型过滤条件。
- 列级策略在返回浏览器前执行。
- 数据源密码和主题模型密钥使用 AES-256-GCM 加密。
- 所有关键动作可写审计。

### 17.4 智能体化

- 一个主题就是一个独立问数智能体。
- 每个智能体可独立配置系统提示词、模型、温度、最大工具轮次、指标范围、数据集和 Skills。
- `TOOL` Skill 决定模型可见工具，`INSTRUCTION` Skill 决定分析策略。
- 核心指标确认和契约工具是强制能力，不受普通 Skill 开关影响。

### 17.5 可观测性

- Runtime 动态投影的 14 个标准阶段。
- 工具调用与废弃尝试。
- 查询计划、契约、问题和校验结果。
- LLM Token、延迟、错误和 Prompt 摘要。
- 用户反馈与知识缺口闭环。

### 17.6 自动化验证

当前有 890+ 项自动化测试，覆盖：

- Agent 权限、上下文继承、工具编排和结果锁。
- 本地指标目录 接口适配、服务令牌和日期解析。
- 查询契约、条件门禁、字段绑定和结果稳定化。
- 时间语义、周/月聚合和数据集查询编译。
- 行级与列级权限、业务数据集、工作区版本和反馈闭环。
- 分析结果契约（可加性、份额归一、变化量自洽）与沙箱分析产物的读取校验。
- 归因方法的评测参考实现（加法、增长贡献、乘法、树形分解）。

## 18. 功能体系

| 功能域 | 已实现能力 | 关键模块 |
| --- | --- | --- |
| 指标体系 | 实时指标目录、类型、详情、口径、维度、关联模型、搜索 | `indicatorService.js`、`indicatorSearch.js` |
| 智能体 | 提示词、模型、API Key、温度、工具轮次、Skills、指标与数据集范围 | `themes`、`skills.js`、`harness.js` |
| 模型管理 | 模型 CRUD、密钥加密、默认模型、主题多模型选择 | `database.js`、`public/js/pages/models.js`、`harness.js` |
| 智能问数 | 多轮会话、上下文模式、NDJSON 流、查询契约、结果锁 | `agent.js`、`memory.js`、`queryContractCompiler.js` |
| 可视化分析 | 自动图表、查询明细、KPI、时间粒度格式 | `chart.js`、`public/js/pages/query.js` |
| 指标体系接入 | 本地指标目录 服务令牌、实时目录和语义查询 | `indicatorService.js` |
| 业务数据集 | Doris/MySQL 注册、字段语义、抽样、只读查询、审计 | `businessDatasets.js` |
| 工作区 | 结果产物与过程文件、版本、血缘、继续加工、CSV/JSON 导出、对话定位 | `workspace.js`、`processArtifacts.js`、`public/js/components/workspaceArtifacts.js` |
| 数据权限 | 主题、指标、数据集、行级、列级、按用户属性取值 | `permissions.js` |
| 质量运营 | 正负反馈、纠错样例、知识缺口、缺口处置 | `feedback.js`、`growth.js` |
| 运行审计 | 问数、同步、权限、数据集、LLM 和产物审计 | `database.js`、`llmAudit.js` |
| 运维 | 健康检查、本地指标目录 状态、数据源测试、统计计数 | `application.js`、`server.js` |

## 19. 当前阶段约束

1. **认证仍是开发态。** 当前通过 `x-user-id` 切换用户，生产必须接入 SSO/OIDC。
2. **SQLite 是单节点存储。** 多实例部署前应迁移到 MySQL/PostgreSQL，并统一会话锁和审计事务。
3. **流式是过程事件流。** 工具调用和阶段实时推送，但 LLM Token 本身尚未逐字流式输出。
4. **指标检索是词法与业务词打分。** 当前不是向量检索，复杂同义词依赖主题提示词和模型理解。
5. **业务规则不做代码内置。** 缺少主题提示词映射时平台应阻断，而不是猜测枚举值。
6. **数据集 SQL 面向 Doris/MySQL 兼容语法。** 接入其他方言需要独立 Builder。
7. **前端模块已按路由和领域拆分。** 核心运行时与各页面模块通过原生 ESM 动态加载，后续扩展页面时只需新增页面模块和路由匹配器。
8. **模型表达仍可能变化。** 数值、排序、时间范围和明细以平台锁定结果为准。

## 20. 阶段性演进建议

### 阶段 A：生产基础

- SSO/OIDC 和正式用户上下文。
- SQLite → MySQL/PostgreSQL。
- 密钥迁移到 KMS/Vault。
- 模型、本地指标目录 和数据集查询限流、超时、重试和成本预算。

### 阶段 B：语义质量

- 建立问题、契约、结果的回归评测集。
- 引入向量检索与语义别名，但保留字段白名单和门禁。
- 扩展时间 DSL、周期计算、同环比和累计口径。
- 建立主题提示词版本管理和变更影响分析。

### 阶段 C：企业协作

- 产物分享、订阅、定时刷新和跨会话复用。
- 数据集血缘、字段级审计和数据质量监控。
- 多租户隔离、任务队列和高可用部署。

## 21. 结论

当前项目的核心不是“让模型连接数据库”，而是一个以指标语义为中心、以查询契约为边界、
以权限执行和数据证据为底座的企业 DataAgent。其最关键的技术资产是：

- 本地指标目录 指标语义适配。
- Contract-first 查询门禁。
- 指标和业务数据集双执行通道。
- 用户级权限下沉到执行层。
- 多轮会话、结果锁和工作区产物。
- 可替换 Harness、Skill Registry 和执行审计。

这套结构已经具备从原型系统向生产级智能问数平台演进的基本骨架，下一阶段重点应从
功能扩展转向身份、存储、限流、评测和语义质量治理。
