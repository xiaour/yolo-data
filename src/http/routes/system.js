import { buildOpenApi } from '../openapi.js';
import { APP_VERSION } from '../../version.js';

export function registerSystemRoutes(table) {
  table.add({
    id: 'system.version',
    method: 'GET',
    path: '/api/version',
    tags: ['system'],
    summary: '读取当前应用版本',
    handler: async ({ response, sendJson }) => {
      sendJson(response, 200, { version: APP_VERSION });
    },
  });

  table.add({
    id: 'system.health',
    method: 'GET',
    path: '/api/health',
    tags: ['system'],
    summary: '运行健康状态',
    handler: async (ctx) => {
      const { response, application, sendJson } = ctx;
      sendJson(response, 200, await application.currentHealth());
    },
  });

  table.add({
    id: 'system.settings.read',
    method: 'GET',
    path: '/api/settings',
    tags: ['system'],
    summary: '读取系统设置（管理员）',
    middleware: ['auth', 'admin'],
    adminOnly: true,
    handler: async (ctx) => {
      const { request, response, database, getRequestUser, sendJson } = ctx;
      const user = await getRequestUser(request, database);
      if (user.role !== 'ADMIN') {
        throw Object.assign(new Error('admin permission required'), { statusCode: 403 });
      }
      sendJson(response, 200, {
        localIndicatorCount: await database.localIndicators.countAsync(),
        codex: await ctx.application.getCodexSettings(),
      });
    },
  });

  table.add({
    id: 'system.settings.codex.update',
    method: 'PUT',
    path: '/api/settings/codex',
    tags: ['system'],
    summary: '更新 Codex Runtime 网络搜索策略（管理员）',
    middleware: ['auth', 'admin'],
    adminOnly: true,
    handler: async (ctx) => {
      const { request, response, database, getRequestUser, readJson, sendJson } = ctx;
      const user = await getRequestUser(request, database);
      if (user.role !== 'ADMIN') throw Object.assign(new Error('admin permission required'), { statusCode: 403 });
      const body = await readJson(request);
      if (typeof body.webSearchEnabled !== 'boolean') {
        throw Object.assign(new Error('webSearchEnabled 必须是布尔值'), { statusCode: 400 });
      }
      const settings = await ctx.application.updateCodexSettings(body);
      await database.addAuditLogAsync({ userId: user.id, action: 'CODEX_WEB_SEARCH_SETTING_UPDATE',
        detail: { webSearchEnabled: settings.webSearchEnabled } });
      sendJson(response, 200, settings);
    },
  });

  table.add({
    id: 'system.metrics',
    method: 'GET',
    path: '/metrics',
    tags: ['system'],
    summary: 'Prometheus 指标（管理员）',
    middleware: ['auth', 'admin'],
    adminOnly: true,
    handler: async (ctx) => {
      const { response, renderMetrics } = ctx;
      const body = renderMetrics();
      response.writeHead(200, {
        'Content-Type': 'text/plain; version=0.0.4; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
        'Cache-Control': 'no-store',
      });
      response.end(body);
    },
  });

  table.add({
    id: 'system.openapi',
    method: 'GET',
    path: '/api/openapi.json',
    tags: ['system'],
    summary: '由路由表生成的 OpenAPI 3.1 文档',
    handler: async (ctx) => {
      const { response, router, sendJson } = ctx;
      sendJson(response, 200, buildOpenApi(router.list(), {
        title: 'YOLO Data API',
        version: APP_VERSION,
      }));
    },
  });

  table.add({
    id: 'system.traces.read',
    method: 'GET',
    path: '/api/traces/:traceId',
    tags: ['system'],
    summary: '按 traceId 还原完整证据链',
    middleware: ['auth'],
    handler: async (ctx) => {
      const { response, database, params, getRequestUser, sendJson, request } = ctx;
      const traceRoute = params;
      const user = await getRequestUser(request, database);
      const evidence = database.getTraceEvidence(traceRoute[0]);
      if (!evidence || evidence.counts.queryPlans + evidence.counts.audit
        + evidence.counts.llmCalls + evidence.counts.datasetQueries === 0) {
        throw Object.assign(new Error('trace not found'), { statusCode: 404 });
      }
      const rows = [
        ...evidence.queryPlans,
        ...evidence.audit,
        ...evidence.llmCalls,
        ...evidence.datasetQueries,
      ];
      const ownsTrace = rows.some(
        (row) => Number(row.userId) === Number(user.id),
      );
      if (user.role !== 'ADMIN' && !ownsTrace) {
        throw Object.assign(new Error('trace not found'), { statusCode: 404 });
      }
      if (user.role === 'ADMIN') {
        sendJson(response, 200, evidence);
        return;
      }
      // Business users never see contracts, SQL, prompts or token usage.
      sendJson(response, 200, {
        traceId: evidence.traceId,
        counts: evidence.counts,
        queryPlans: evidence.queryPlans.map((plan) => ({
          id: plan.id,
          themeId: plan.themeId,
          sessionId: plan.sessionId,
          sourceType: plan.sourceType,
          question: plan.question,
          status: plan.status,
          createdAt: plan.createdAt,
        })),
        audit: evidence.audit.map((row) => ({
          id: row.id,
          action: row.action,
          createdAt: row.createdAt,
        })),
        llmCalls: [],
        datasetQueries: [],
      });
    },
  });
}
