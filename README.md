[English](README_EN.md) | 简体中文

<h1 align="center">YOLO Data Agent|企业级智能问数与分析平台</h1>

<p align="center"><b>让业务人员用自然语言问数，但每一个数字都能被审计。</b></p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue.svg" alt="license"></a>
  <img src="https://img.shields.io/badge/node-%3E%3D22.5-brightgreen" alt="node">
  <img src="https://img.shields.io/badge/docker-sandbox-2496ED" alt="docker">
</p>

大多数「ChatBI / Text-to-SQL」项目的做法是：把表结构丢给模型，让它写 SQL。
问题不在它写错，而在**它写对了你也没法证明它对**——口径藏在模型的隐式理解里，会话一关，什么都没了。

YOLO 换了个做法：**模型只提意图，平台编译成查询契约，校验通过才允许碰数据。**

| | 直接生成 SQL | YOLO |
|---|---|---|
| 谁决定口径 | 模型 | 已登记的指标定义（带版本） |
| 越权风险 | 靠提示词约束 | 权限条件编译进 SQL，提示词绕不过去 |
| 出错能否回溯 | 不能 | 查询契约 + 结果快照 + 结果指纹 + 来源复算 |
| 简单问题 | 也走完整链路 | 走确定性快速链路，逐轮路由 |
| 复杂归因 | 一次生成，容易编 | 多步规划 + 结果校验后才出结论 |

### 60 秒跑起来

```bash
git clone https://github.com/xiaour/yolo-data.git && cd yolo-data
bash start.sh        # Windows: .\start.ps1
# 打开 http://localhost:8088/ ，首次登录后请立即改默认口令
```
=======
<h1 align="center">YOLO Data Agent</h1>


<p align="center"><b>让业务人员用自然语言问数，但每一个数字都能被审计。</b></p>

<p align="center"><sub>不是 YOLO 目标检测 / 数据集标注项目。如果你在找那个，请直接关掉。</sub></p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue.svg" alt="license"></a>
  <img src="https://img.shields.io/badge/node-%3E%3D22.5-brightgreen" alt="node">
  <img src="https://img.shields.io/badge/docker-sandbox-2496ED" alt="docker">
</p>

大多数「ChatBI / Text-to-SQL」项目的做法是：把表结构丢给模型，让它写 SQL。
问题不在它写错，而在**它写对了你也没法证明它对**——口径藏在模型的隐式理解里，会话一关，什么都没了。

YOLO 换了个做法：**模型只提意图，平台编译成查询契约，校验通过才允许碰数据。**

| | 直接生成 SQL | YOLO |
|---|---|---|
| 谁决定口径 | 模型 | 已登记的指标定义（带版本） |
| 越权风险 | 靠提示词约束 | 权限条件编译进 SQL，提示词绕不过去 |
| 出错能否回溯 | 不能 | 查询契约 + 结果快照 + 结果指纹 + 来源复算 |
| 简单问题 | 也走完整链路 | 走确定性快速链路，逐轮路由 |
| 复杂归因 | 一次生成，容易编 | 多步规划 + 结果校验后才出结论 |

### 60 秒跑起来

```bash
git clone https://github.com/xiaour/yolo-data.git && cd yolo-data
bash start.sh        # Windows: .\start.ps1
# 打开 http://localhost:8088/ ，首次登录后请立即改默认口令
```

### 它适合谁

- 业务要拿这些数做决策，出了问题要有人负责的团队
- 已经有指标平台 / 语义层，缺一个能真正跑起来的问数入口
- 受够了「demo 很惊艳，上线没人用」的 ChatBI 项目

### 现在最需要什么

不是 star，是**挑刺的人**：

- 做过 NL2SQL / Text2SQL 的：来评价「契约编译」是不是多此一举
- 做安全的：来打权限模型，看能不能绕过
- 做 BI / 指标平台的：来指出语义层在什么组织结构下会失效

## 设计目标

- **让业务问题可执行**：把自然语言转成明确的指标、维度、时间、筛选、排序和分析目标。
- **让查询口径可治理**：正式指标绑定数据集、公式、聚合、适用范围和版本；尚未登记的查询明确标记为数据集字段口径。
- **让数据访问可控制**：主题、指标、数据集及行列权限在服务端执行，不能通过提示词绕过。
- **让结果可复查**：保存查询契约、执行计划、结果指纹、数据 Hash、工作区产物和审计记录。
- **让简单问题足够快、复杂问题能够拆解**：每轮独立判断执行路径，不把整个会话锁死在某一种计算模式。

## 核心设计原则

### 1. YOLO 会话是唯一上下文事实源

会话消息、任务状态、继承条件、澄清结果、权限和工作区产物统一由 YOLO 管理。每一轮执行都会形成版本化上下文，任何模型或规划线程都不能自行决定是否继承上一轮的指标、时间或筛选条件。

这使“按省区分组呢”“换成今年”“只看华东”等追问能够基于明确的任务状态继续，而不是依赖模型猜测聊天历史。

### 2. Contract-first：先形成契约，再访问数据

模型只提交结构化查询意图。平台将其编译为查询契约，并在执行前校验：

- 指标、维度和字段是否存在且已启用；
- 聚合、公式、时间字段和固定过滤是否符合已登记的指标定义，语义及权限版本是否仍然有效；
- 时间范围和聚合粒度是否明确；
- 枚举值和业务规则是否有可追溯来源；
- 当前用户是否拥有主题、数据集、行和列权限；
- 查询是否满足只读、限行和稳定排序要求。

契约未通过时不会执行数据查询，也不会用相近字段拼凑答案。

### 3. 模型提议，平台裁决

模型负责语义理解、任务规划、分析方法选择和业务表达。平台负责日期计算、权限交集、字段白名单和只读 SQL 编译；分析代码只处理已物化的快照。正式报告的数值还要绑定来源与计算表达式，由平台独立复算，不能靠模型自报“已验证”通过检查。

### 4. 逐轮路由，而不是会话级模式绑定

简单问数优先走低延迟确定性链路；复杂对比、归因、诊断、报告和代码分析进入多步规划链路。路由每轮重新判断，已有规划线程不会强制后续简单问题继续走复杂路径；中间发生的快速问数会在下一次复杂分析时补入规范上下文。

### 5. Workflow 是执行投影，不是固定流水线

平台定义 14 个标准阶段，作为 Runtime、门禁、Skills、审计和页面展示的共同语言，但不会要求每个问题机械执行全部阶段。页面只展示本轮真实发生的步骤，Skills 也只在对应阶段参与规划、执行或结果验证。

### 6. 结果优先于叙述

每次查询形成独立快照。简单问数直接基于查询结果回答；复杂分析可以带明确目的和前序契约引用补充取证，每轮最多六个查询契约，保留全部快照。追问和结果操作优先复用已有结果。

结果验证和反思完成后才输出回答正文，执行进度仍实时展示。正式报告通过来源对账后发布规范化 JSON 和 Markdown；原因解释、机会和行动建议按待验证假设处理。不同查询是独立读取，不保证数据库级同一时点快照。

### 7. 个人记忆需要治理

自动提炼的业务知识、术语、时间范围和口径先进入“待确认”，用户确认后才可合并为长期记忆；普通展示偏好可自动合并。个人记忆不能覆盖正式指标或权限。已有文档保留，历史口径仍需人工复核。

指标登记、严格模式、报告证据绑定和记忆确认见[指标语义与分析治理](docs/semantic-analysis-governance.md)。

## 总体架构

```mermaid
flowchart TB
  USER["业务用户 / 管理员"] --> UI["问数与管理界面"]
  UI --> API["HTTP API / NDJSON 事件流"]

  API --> AGENT["YOLO Agent Orchestrator"]
  AGENT --> CONTEXT["会话上下文与任务状态"]
  AGENT --> ROUTER["逐轮任务识别与 Runtime 路由"]
  ROUTER --> FAST["确定性快速链路"]
  ROUTER --> PLAN["多步规划 Runtime"]

  FAST --> CONTRACT["查询契约与确定性门禁"]
  PLAN --> CONTRACT
  CONTRACT --> TOOLS["受控查询 / 分析 / Skills"]
  METRICS["指标目录 / 正式定义与版本"] --> CONTRACT
  TOOLS --> DATA["业务数据集 / 只读 SQL"]
  DATA --> SNAPSHOT["不可覆盖的查询快照"]
  SNAPSHOT --> SANDBOX["隔离代码分析"]
  SNAPSHOT --> VERIFY["来源对账 / 结果校验 / 反思"]
  SANDBOX --> VERIFY
  VERIFY --> RESULT["通过校验的回答与报告"]
  RESULT --> WORKSPACE["会话、工作区、反馈与审计"]

  CONFIG["主题、模型、语义、权限配置"] --> AGENT
  STORE["SQLite / MySQL 平台库"] --> AGENT
  AGENT --> STORE
```

### 架构分层

| 层级 | 主要职责 |
| --- | --- |
| 体验层 | 问数、连续追问、澄清、图表、Markdown 报告和工作区文件 |
| Agent 编排层 | 上下文解析、逐轮路由、工具编排、异常恢复、反思与回答生成 |
| 语义与治理层 | 正式指标定义与版本、字段口径、值域、查询契约、权限和门禁 |
| 执行层 | 数据集只读查询、派生计算、隔离代码分析、来源复算和发布校验 |
| 持久化层 | 用户、主题、会话、任务状态、工作区、审计和平台配置 |

复杂任务的多步规划可以由项目内置的开源 Runtime 承担；它只是 Agent 编排层的一个可替换执行组件。YOLO 会话、查询契约、权限和结果证据始终由平台掌控。

## 一轮问数如何执行

```text
用户问题
  → 读取 YOLO 会话、长期记忆和主题配置
  → 识别新问题、追问、结果操作或口径澄清
  → 选择快速链路或多步规划链路
  → 解析指标、维度、时间和业务筛选
  → 编译并校验查询契约
  → 执行只读查询，保存独立快照；复杂分析可按计划补充取证
  → 基于快照计算，生成报告并复算来源证据
  → 结果校验与反思通过后发布回答、图表或规范化报告
  → 保存任务状态、工作区产物和审计证据
```

已有会话的查询、异常恢复和执行后反思共用会话锁。工作区、会话及文件按账号校验归属；正式多账号部署应使用会话鉴权。

## 核心能力

- **业务智能体**：每个主题独立配置提示词、模型、Skills、指标、数据集、默认口径和示例问题。
- **指标与业务数据集**：本地指标目录管理定义，业务数据集负责实际取数；支持 MySQL、TiDB、Doris、PostgreSQL 数据源。
- **字段语义治理**：维护字段业务名、角色、聚合方式、值域、别名、默认时间字段和启用状态。
- **连续分析**：支持追问、分组、排行、趋势、同比环比、占比、派生指标、归因和机会点分析。
- **定时任务**：在定时任务页选择每天、每周或每月的执行时间，也可在问数中输入“每天早上 8 点分析昨天的销售额”直接创建。任务按当前账号权限执行，结果保存在运行记录、独立会话与工作区。
- **分析报告与工作区**：保留查询快照、图表和证据；查询表格可导出 CSV、JSON、XLSX，正式分析报告发布经过校验的 Markdown 和 JSON。模型生成的其他附件不会自动获得验证资格。
- **指标版本与严格模式**：语义绑定进入查询契约、指纹和产物；语义或权限变更后旧契约停止执行，完成指标登记的主题可设为仅允许正式指标。
- **用户记忆**：业务口径确认与偏好自动沉淀分开，支持版本、回滚及个人作用域。
- **权限控制**：支持主题、指标、数据集授权，以及行级过滤和列隐藏/脱敏。
- **Skills 与 MCP**：扩展规划规范、结果验证和外部查询能力，但不能绕过契约与权限。
- **可观测性**：记录动态 Workflow、工具调用、模型调用、Token、查询计划、错误、反馈和知识缺口。
- **异常恢复**：对可恢复故障执行有界重试与换策略规划，取消、权限等终止错误不会盲目重试。
- **内网搜索控制**：系统设置显式控制 Codex Runtime 的 WebSearch，默认关闭；只开放公开网页搜索能力，不改变 YOLO 数据权限。

## 在线演示

- 地址：[http://49.232.39.8/](http://49.232.39.8/)
- 账号：`admin`
- 密码：`yolo123456`

## 页面截图

![开始问数](docs/screenshots/query_index.png)

![实际问数](docs/screenshots/query.png)

![智能体配置](docs/screenshots/agent.png)

## 快速开始

### 环境要求

- Node.js `>= 22.5`
- npm 或 pnpm
- Python `3.11+`，用于启动脚本初始化的本地分析依赖
- 执行生成式 Python 分析需 Docker 或 Podman，以及专用沙箱镜像；普通问数不要求沙箱可用
- 平台状态库使用 SQLite 或 MySQL
- 至少一个兼容 Responses API 的模型服务

### Linux

```bash
git clone https://github.com/xiaour/yolo-data.git yolo-data
cd yolo-data
bash start.sh
```

### Windows PowerShell

```powershell
git clone https://github.com/xiaour/yolo-data.git yolo-data
cd yolo-data
.\start.ps1
```

启动脚本会在首次运行时引导初始化依赖和平台数据库，后续运行直接启动服务。默认访问地址为 [http://localhost:8088/](http://localhost:8088/)。

### 准备代码分析沙箱

需要复杂报告或 Python 代码分析时，先启动 Docker，在项目根目录构建沙箱镜像：

```bash
docker build -f config/sandbox/Dockerfile -t yolo-data-sandbox:local .
```

应用必须能调用执行主机的 Docker/Podman。仅在本机安装 Python 不会启用默认代码执行；隔离环境缺失时明确失败，不自动回退到宿主机。详细说明见[代码执行隔离](docs/code-sandbox.md)。

### Docker Compose

```bash
docker compose up -d --build
```

该命令启动平台服务，默认 Compose 尚未接通分析容器的调用与目录映射。若平台本身运行在容器内，需另外配置分析执行环境；仅构建沙箱镜像并不代表已接通，见[沙箱部署说明](docs/code-sandbox.md)。

首次登录后请立即修改默认口令。公网部署必须启用 `AUTH_MODE=session`，并放在 HTTPS 反向代理后运行。

## 首次配置顺序

1. 在“模型管理”中添加 Responses API 兼容模型，并设置平台或主题默认模型。
2. 创建业务数据源和数据集，同步并确认字段角色、业务名称、聚合方式、时间字段和值域。
3. 在本地指标中登记正式定义并绑定数据集、公式和范围；没有登记的旧目录只提供描述，不能代替可执行指标定义。
4. 创建或编辑智能体，绑定模型、数据范围、Skills 和主题提示词。
5. 配置用户授权及行列权限，然后使用业务账号验证问数结果。

已有项目无需启动时重写配置。按需迁移正式指标；完成迁移后可开启主题严格模式。已导入数据库的旧版分析 Skill 需主动同步，已合并的历史记忆需人工复核，操作见[治理说明](docs/semantic-analysis-governance.md)。

## 配置约定

- `yolo-conf.yaml` 保存可共享的平台结构和默认配置，文件内包含中英双语说明。
- `.env` 保存当前机器的数据库密码、模型 Key 等机密信息，不要提交到 Git。
- 配置优先级：进程环境变量 > `.env` > `yolo-conf.yaml` > 内置默认值。
- 模型服务必须提供 `/responses`；平台不再调用 Completions 或 Chat Completions API。
- 正式指标定义决定公式、聚合和适用范围；主题语义用于术语、别名和默认规则，个人记忆不能覆盖正式定义。业务规则不要硬编码到平台核心。
- 主题可设置 `semanticPolicy.policies.requireGovernedMetrics=true`，拒绝未绑定正式指标的查询；默认保留已登记字段的查询能力。

Docker Compose 的宿主机 `.env` 主要用于变量替换，只有显式传入容器或挂载的配置才在应用内生效。

常用环境变量示例见 [`.env.example`](.env.example)。完整配置说明见 [`yolo-conf.yaml`](yolo-conf.yaml)。

## 安全与生产部署

- 模型不会获得数据库账号、物理连接或任意 SQL 执行能力。
- 数据集查询由平台生成只读 SQL，并执行字段白名单、限行和权限校验。
- 用户筛选与所有行权限条件取交集，列隐藏和脱敏按源字段处理，不能通过输出别名规避。
- 上传内容进入模型上下文前执行提示注入清洗。
- API Key 和数据库密码应放在 `.env` 或真实进程环境变量中。
- Python 分析代码默认通过 Docker/Podman 隔离执行。先运行 `docker build -f config/sandbox/Dockerfile -t yolo-data-sandbox:local .`；Docker 不可用时明确报错，不回退到宿主机执行。部署与验证见 [代码执行隔离](docs/code-sandbox.md)。
- SQLite 适合单机部署；多实例部署建议使用 MySQL 平台库，并统一会话锁、文件存储和审计设施。
- 对外部署前必须修改默认账号密码、启用会话鉴权并配置 HTTPS。

## API 示例

```bash
curl -N -X POST http://localhost:8088/api/chat/query/stream \
  -H 'Content-Type: application/json' \
  -b cookie.txt \
  -d '{
    "themeId": 1,
    "question": "与去年同期相比，哪些客户下降较多？有什么机会点？"
  }'
```

## 相关文档

- [系统架构](docs/architecture.md)
- [观远指标中心概念与 YOLO 语义层集成设计](docs/guandata-metric-module-core-design.md)
- [定时任务：创建、执行与部署](docs/scheduled-tasks.md)
- [指标语义、分析证据与记忆治理](docs/semantic-analysis-governance.md)
- [代码执行隔离](docs/code-sandbox.md)
- [长期记忆架构](docs/memory-architecture.md)
- [Skill 上传与验收](docs/skill-upload.md)
- [PostgreSQL 接入](docs/postgresql.md)
- [MCP 连接器](mcp-connector/README.md)
- [Demo 数据说明](config/demo/README.md)

## 参与贡献

- 业务特定词表、映射和公式不要写入平台核心代码。
- 保持 Contract-first、权限强制和结果证据边界。
- 新功能和回归修复应补充对应测试与评测用例。
- 已登记的大文件应持续拆分，不要静默提高体积基线。

## 许可证

Apache License 2.0，详见 [LICENSE](LICENSE)。
