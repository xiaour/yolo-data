[简体中文](README.md) | English

# YOLO Data Agent | Governed Conversational Analytics

YOLO Data Agent is built for teams that need consistent business definitions, enforceable data permissions, and reviewable analytical evidence. Users ask, refine, break down, and analyze business questions in natural language. Administrators configure topics, metrics, datasets, models, Skills, and access boundaries.

The platform does not treat model-generated SQL as a trustworthy answer. Models interpret questions, propose plans, and explain results; YOLO owns context resolution, query contracts, authorization, read-only query generation, result locking, and evidence persistence.

## Design Goals

- **Make business questions executable:** translate natural language into explicit metrics, dimensions, time ranges, filters, ordering, and analytical goals.
- **Govern business meaning:** bind governed metrics to datasets, formulas, aggregations, scope, and versions; distinguish dataset-defined queries from registered governed metrics.
- **Control data access:** enforce topic, metric, dataset, row, and column permissions on the server.
- **Make results reviewable:** retain query contracts, plans, fingerprints, data hashes, workspace artifacts, and audit records.
- **Use one planning runtime with governed execution:** every data question is planned by the Runtime, while YOLO enforces the same semantic, permission, and evidence gates for simple and complex requests.

## Design Principles

### 1. The YOLO session is the sole context authority

YOLO owns conversation messages, task state, inherited conditions, clarification decisions, permissions, and workspace references. Every turn receives a versioned context. A model or planning thread cannot independently inherit a prior metric, time range, or filter.

This lets follow-ups such as “group it by region,” “use this year,” or “only East China” continue from explicit task state instead of guessed chat history.

### 2. Contract-first: validate before accessing data

Models submit structured query intent. YOLO compiles it into a query contract and checks that:

- metrics, dimensions, and fields exist and are enabled;
- aggregation, formulas, time fields, and fixed filters match registered definitions, and semantic and permission versions remain valid;
- time ranges and aggregation grain are explicit;
- enum values and business rules have traceable sources;
- the user has topic, dataset, row, and column access;
- the query remains read-only, bounded, and deterministically ordered.

No data query runs until the contract passes. The platform does not substitute a similar field to manufacture an answer.

### 3. The model proposes; the platform decides

Models interpret questions, plan work, select methods, and communicate results. YOLO owns date calculations, permission intersections, field allowlists, and read-only SQL compilation; analysis code operates only on materialized snapshots. Formal report values must bind to source evidence and expressions that the platform independently recomputes. A model's assertion that a result is verified is insufficient.

### 4. Runtime plans every data turn; YOLO owns context

Codex Runtime plans every question and analysis turn, including simple summaries. If it is unavailable, the request fails explicitly instead of silently switching to another planner. YOLO sessions remain the sole context authority; durable Runtime threads store planning continuity only. Session directives and presentation-only actions remain deterministic platform operations and do not trigger data-query planning.

### 5. Workflow is a system Skill, not a fixed pipeline

The 14 standard stages are captured in a system-level Workflow Skill loaded into every Runtime turn. They are optional planning vocabulary, not a mandatory pipeline. The server still enforces query contracts, permissions, SQL execution, result checks, and report evidence; instructions cannot replace those hard gates.

### 6. Results precede narrative

Each query creates an independent snapshot. Simple queries answer directly from results; complex analyses may supplement evidence with an explicit purpose and parent contract, up to six query contracts per run. Follow-ups and result operations prefer existing snapshots.

Answer text is streamed after result validation and reflection, while execution progress remains live. Formal reports publish canonical JSON and Markdown after reconciliation. Explanations, opportunities, and actions remain hypotheses to validate. Separate queries do not guarantee a common database snapshot time.

### 7. Personal memory requires governance

Automatically distilled business knowledge, terminology, time defaults, and metric conventions require user confirmation before consolidation. Display preferences may consolidate automatically. Personal memory cannot override governed metrics or permissions. Existing documents are preserved and historical conventions still need human review.

See [semantic governance](docs/semantic-analysis-governance.md) for metric registration, strict mode, report evidence bindings, and memory approval.

## Architecture

```mermaid
flowchart TB
  USER["Business user / administrator"] --> UI["Query and administration UI"]
  UI --> API["HTTP API / NDJSON event stream"]

  API --> AGENT["YOLO Agent Orchestrator"]
  AGENT --> CONTEXT["Conversation context and task state"]
  AGENT --> ROUTER["Per-turn intent and runtime routing"]
  ROUTER --> PLAN["Per-turn planning Runtime + system Workflow Skill"]
  PLAN --> CONTRACT["Query contract and deterministic gates"]
  CONTRACT --> TOOLS["Governed query / analysis / Skills"]
  METRICS["Metric catalog / definitions and versions"] --> CONTRACT
  TOOLS --> DATA["Business datasets / read-only SQL"]
  DATA --> SNAPSHOT["Immutable query snapshots"]
  SNAPSHOT --> SANDBOX["Isolated code analysis"]
  SNAPSHOT --> VERIFY["Source reconciliation / validation / reflection"]
  SANDBOX --> VERIFY
  VERIFY --> RESULT["Validated answers and reports"]
  RESULT --> WORKSPACE["Conversation, workspace, feedback, and audit"]

  CONFIG["Topics, models, semantics, and permissions"] --> AGENT
  STORE["SQLite / MySQL platform database"] --> AGENT
  AGENT --> STORE
```

### Layers

| Layer | Responsibility |
| --- | --- |
| Experience | Questions, follow-ups, clarification, charts, Markdown reports, and workspace files |
| Agent orchestration | Context resolution, per-turn routing, tools, recovery, reflection, and answer generation |
| Semantics and governance | Governed metric definitions and versions, dataset field semantics, value domains, contracts, permissions, and gates |
| Execution | Read-only dataset queries, derived calculations, isolated code analysis, source reconciliation, and publication validation |
| Persistence | Users, topics, sessions, task state, workspaces, audit, and platform configuration |

Complex tasks can use the bundled open-source planning runtime, but it is only a replaceable component in the orchestration layer. YOLO continues to own conversation context, query contracts, authorization, and result evidence.

## Query Lifecycle

```text
User question
  → load the YOLO session, long-term memory, and topic configuration
  → classify a new question, follow-up, result operation, or clarification
  → select the deterministic or multi-step planning path
  → resolve metrics, dimensions, time, and business filters
  → compile and validate the query contract
  → execute read-only queries and save separate snapshots; supplement evidence when needed
  → compute from snapshots and reconcile report values to their sources
  → publish the answer, chart, or canonical report after validation and reflection
  → persist task state, workspace artifacts, and audit evidence
```

Queries, recovery, and reflection for an existing session share a session lock. Workspaces, sessions, and files enforce account ownership; multi-account deployments should use session authentication.

## Core Capabilities

- **Business DataAgents:** independently configure prompts, models, Skills, metrics, datasets, defaults, and example questions for each topic.
- **Metrics and datasets:** local catalogs manage definitions; business datasets execute actual queries against MySQL, TiDB, Doris, and PostgreSQL sources.
- **Field semantics:** manage business names, roles, aggregations, value domains, aliases, default time fields, and enabled state.
- **Continuous analysis:** support follow-ups, grouping, ranking, trends, period comparison, shares, derived metrics, attribution, and opportunity analysis.
- **Scheduled tasks:** create daily, weekly, or monthly tasks in the task editor, or ask an agent in natural language. Runs use the owner's current permissions and save results to run history, a separate chat session, and its workspace. The server must remain running.
- **Web search control:** admins can explicitly enable Codex Runtime WebSearch in System Settings. It is disabled by default; this controls Codex's public web-search tool only, not data-source permissions or the configured model provider's network access.
- **Reports and workspaces:** retain query snapshots, charts, and evidence. Query tables export as CSV, JSON, or XLSX; formal reports publish validated Markdown and JSON. Other model-generated attachments do not automatically qualify as verified output.
- **Semantic versions and strict mode:** bindings propagate through contracts, fingerprints, and artifacts. Semantic or permission changes stop stale execution; migrated topics can require governed metrics only.
- **User memory:** business-rule approval is separate from automatic preference consolidation, with versions, rollback, and personal scope.
- **Permissions:** enforce topic, metric, and dataset grants plus row filtering and column hiding or masking.
- **Skills and MCP:** extend planning guidance, validation, and external query access without bypassing contracts or permissions.
- **Observability:** record dynamic workflow stages, tool calls, model calls, tokens, query plans, errors, feedback, and knowledge gaps.
- **Recovery:** apply bounded retry and strategy replanning to recoverable failures while stopping immediately for cancellation or permission errors.

## Online Demo

- URL: [http://49.232.39.8/](http://49.232.39.8/)
- Account: `admin`
- Password: `yolo123456`

## Screenshots

![Start a query](docs/screenshots/query_index.png)

![Conversational analytics](docs/screenshots/query.png)

![DataAgent configuration](docs/screenshots/agent.png)

## Quick Start

### Requirements

- Node.js `>= 22.5`
- npm or pnpm
- Python `3.11+` for local analysis dependencies prepared by the launcher
- Docker or Podman and the dedicated sandbox image for generated Python analysis; ordinary queries do not require an available sandbox
- SQLite or MySQL for platform state
- At least one Responses API-compatible model service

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

The launcher guides first-time dependency and platform database initialization. Later runs start the service directly. Open [http://localhost:8088/](http://localhost:8088/) by default.

### Prepare the code analysis sandbox

For complex reports or generated Python analysis, start Docker and build the dedicated image from the project root:

```bash
docker build -f config/sandbox/Dockerfile -t yolo-data-sandbox:local .
```

The application needs access to the execution host's Docker/Podman runtime. Installing host Python alone does not enable default code execution. Missing isolation fails explicitly without falling back to host Python. See [sandbox setup](docs/code-sandbox.md).

### Docker Compose

```bash
docker compose up -d --build
```

This starts the platform. The default Compose configuration does not connect the application to the analysis container runtime and its directory mappings. A containerized platform needs separate execution-environment setup; building the sandbox image alone does not establish that connection. See [sandbox deployment](docs/code-sandbox.md).

Change the default password after the first login. Public deployments must use `AUTH_MODE=session` behind an HTTPS reverse proxy.

## Initial Configuration

1. Add a Responses API-compatible model and select the platform or topic default.
2. Create business sources and datasets, synchronize fields, and confirm roles, business names, aggregations, time fields, and value domains.
3. Register governed metrics in the local catalog, binding datasets, formulas, and scope. Legacy descriptive entries are not executable metric definitions.
4. Configure a DataAgent with its model, data scope, Skills, and topic prompt.
5. Grant users access and row or column policies, then verify results with a business account.

Startup does not rewrite existing project configuration. Migrate metric definitions as needed, then enable strict mode for completed topics. Previously imported analytical Skills require an explicit sync, and consolidated historical memory needs human review. See [migration and governance](docs/semantic-analysis-governance.md).

## Configuration Rules

- `yolo-conf.yaml` contains shareable platform structure and defaults with bilingual comments.
- `.env` stores machine-local database passwords, model keys, and other secrets and must not be committed.
- Precedence is process environment > `.env` > `yolo-conf.yaml` > built-in defaults.
- Model services must expose `/responses`; Completions and Chat Completions are not used.
- Governed definitions determine formulas, aggregation, and scope. Topic semantics supply terminology, aliases, and defaults; personal memory cannot override governed definitions. Keep business-specific rules out of platform core code.
- Set `semanticPolicy.policies.requireGovernedMetrics=true` on a topic to reject queries without a governed metric binding. Dataset-defined queries remain available by default.

The host `.env` used by Docker Compose primarily supplies interpolation values. Only explicitly passed variables or mounted configuration reach the application container.

See [`.env.example`](.env.example) for common variables and [`yolo-conf.yaml`](yolo-conf.yaml) for complete configuration descriptions.

## Security and Production Deployment

- Models never receive database credentials, physical connections, or arbitrary SQL execution access.
- YOLO generates read-only SQL and enforces field allowlists, row limits, and permissions.
- User filters intersect all row policies. Column hiding and masking follow source fields, preventing output aliases from bypassing restrictions.
- Uploaded content is sanitized for prompt injection before entering model context.
- Keep API keys and database passwords in `.env` or real process environment variables.
- Python analysis uses Docker/Podman isolation by default. Build the runtime with `docker build -f config/sandbox/Dockerfile -t yolo-data-sandbox:local .`. Missing isolation fails explicitly without falling back to host Python. See [sandbox setup](docs/code-sandbox.md).
- SQLite suits single-node deployments. Multi-instance deployments should use the MySQL platform store and shared locking, file storage, and audit infrastructure.
- Change default credentials, enable session authentication, and configure HTTPS before public exposure.

## API Example

```bash
curl -N -X POST http://localhost:8088/api/chat/query/stream \
  -H 'Content-Type: application/json' \
  -b cookie.txt \
  -d '{
    "themeId": 1,
    "question": "Which customers declined most year over year, and where are the opportunities?"
  }'
```

## Documentation

- [System architecture](docs/architecture.md)
- [Scheduled tasks: creation, execution, and deployment (Chinese)](docs/scheduled-tasks.md)
- [Metric semantics, analytical evidence, and memory governance](docs/semantic-analysis-governance.md)
- [Code execution isolation](docs/code-sandbox.md)
- [Long-term memory architecture](docs/memory-architecture.md)
- [Skill upload and acceptance](docs/skill-upload.md)
- [PostgreSQL integration](docs/postgresql.md)
- [MCP connector](mcp-connector/README.md)
- [Demo data](config/demo/README.md)

## Contributing

- Keep business-specific vocabulary, mappings, and formulas out of platform core code.
- Preserve contract-first execution, mandatory permissions, and evidence boundaries.
- Add tests and evaluation cases for new features and regressions.
- Continue splitting registered large files instead of silently raising size baselines.

## License

Apache License 2.0. See [LICENSE](LICENSE).
