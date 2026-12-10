import assert from 'node:assert/strict';
import test from 'node:test';
import { withSkillServer } from './fixtures/skillServer.js';

test('Codex WebSearch setting is admin-only, defaults off, persists, and restarts cached runtimes', async () => {
  await withSkillServer(async ({ application, request, login }) => {
    const admin = await login('admin');
    const analyst = await login('east_manager');
    const initial = await request('/api/settings', { cookie: admin });
    assert.equal(initial.data.codex.webSearchEnabled, false);
    assert.equal((await request('/api/settings')).response.status, 401);

    const cached = { close() { this.closed = true; } };
    application.codexRuntimePool.cache.set('test-cache', cached);
    const enabled = await request('/api/settings/codex', { cookie: admin, method: 'PUT', body: { webSearchEnabled: true } });
    assert.equal(enabled.response.status, 200);
    assert.equal(enabled.data.webSearchEnabled, true);
    assert.equal(cached.closed, true);
    assert.equal(application.codexRuntimePool.baseConfig.webSearchEnabled, true);
    assert.equal((await request('/api/settings/codex', { cookie: analyst, method: 'PUT', body: { webSearchEnabled: false } })).response.status, 403);
    assert.equal((await request('/api/settings/codex', { cookie: admin, method: 'PUT', body: { webSearchEnabled: 'true' } })).response.status, 400);

    const disabled = await request('/api/settings/codex', { cookie: admin, method: 'PUT', body: { webSearchEnabled: false } });
    assert.equal(disabled.data.webSearchEnabled, false);
    assert.equal((await request('/api/settings', { cookie: admin })).data.codex.webSearchEnabled, false);
  });
});
