export function registerScheduledTaskRoutes(table) {
  const add = (id, method, path, handler, extra = []) => table.add({ id, method, path, tags: ['scheduled-tasks'],
    middleware: ['auth', ...extra], handler: async ctx => {
      const service = ctx.application.scheduledTasks;
      const user = ctx.user;
      const result = await handler(ctx, service, user.id);
      ctx.sendJson(ctx.response, 200, result);
    } });
  add('scheduledTasks.list', 'GET', '/api/scheduled-tasks', async (ctx, service, userId) => ({
    ...await service.repository.list(userId, { page: ctx.query.get('page'), pageSize: ctx.query.get('pageSize'), keyword: ctx.query.get('keyword') ?? ctx.query.get('q') ?? '' }),
    scheduler: { enabled: service.stats().enabled },
  }));
  add('scheduledTasks.interpret', 'POST', '/api/scheduled-tasks/interpret', async (ctx, service, userId) =>
    service.interpret(userId, await ctx.readJson(ctx.request), { signal: ctx.signal }), ['rateLimit:chat', 'timeout:30s']);
  add('scheduledTasks.create', 'POST', '/api/scheduled-tasks', async (ctx, service, userId) =>
    service.save(userId, await ctx.readJson(ctx.request)), ['rateLimit:default']);
  add('scheduledTasks.read', 'GET', '/api/scheduled-tasks/:taskId', (ctx, service, userId) => service.owned(ctx.params[0], userId));
  add('scheduledTasks.update', 'PUT', '/api/scheduled-tasks/:taskId', async (ctx, service, userId) =>
    service.save(userId, await ctx.readJson(ctx.request), ctx.params[0]));
  add('scheduledTasks.status', 'PUT', '/api/scheduled-tasks/:taskId/status', async (ctx, service, userId) =>
    service.setEnabled(ctx.params[0], userId, (await ctx.readJson(ctx.request)).enabled));
  add('scheduledTasks.delete', 'DELETE', '/api/scheduled-tasks/:taskId', (ctx, service, userId) => service.remove(ctx.params[0], userId));
  add('scheduledTasks.run', 'POST', '/api/scheduled-tasks/:taskId/run', (ctx, service, userId) => service.runNow(ctx.params[0], userId), ['rateLimit:chat']);
  add('scheduledTasks.runs', 'GET', '/api/scheduled-tasks/:taskId/runs', async (ctx, service, userId) => {
    await service.owned(ctx.params[0], userId);
    return service.repository.runs(ctx.params[0], userId, ctx.query.get('page'));
  });
}
