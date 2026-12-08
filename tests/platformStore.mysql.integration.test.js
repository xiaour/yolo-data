// Parity coverage for the async platform store domains that only run on the
// MySQL backend (platform settings, user preferences, knowledge gaps, MCP
// API keys and query contracts, chat sessions/messages). Skipped unless a
// live MySQL is provided via YOLO_MYSQL_UPLOAD_TEST_*; CI runs it in the
// "MySQL persistence acceptance" job.
import assert from 'node:assert/strict';
import test from 'node:test';
import { initializePlatformDatabase } from '../src/platformDatabase.js';

const databaseName = process.env.YOLO_MYSQL_UPLOAD_TEST_DATABASE;

function mysqlConfig() {
  return {
    host: process.env.YOLO_MYSQL_UPLOAD_TEST_HOST ?? '127.0.0.1',
    port: Number(process.env.YOLO_MYSQL_UPLOAD_TEST_PORT ?? 3306), database: databaseName,
    user: process.env.YOLO_MYSQL_UPLOAD_TEST_USER ?? 'root',
    password: process.env.YOLO_MYSQL_UPLOAD_TEST_PASSWORD ?? 'test',
    connectionLimit: 6,
  };
}

async function openStore(t, tag) {
  const platform = await initializePlatformDatabase({ backend: 'mysql', mysql: mysqlConfig() });
  const database = platform.database;
  const admin = (await database.listUsersAsync()).find((item) => item.username === 'admin');
  const [theme] = await database.listThemesAsync();
  t.after(async () => {
    try {
      await database.execute('DELETE FROM mcp_query_contracts WHERE contract_id LIKE ?', [`${tag}:%`]);
      await database.execute('DELETE FROM mcp_api_keys WHERE key_id LIKE ?', [`${tag}:%`]);
      await database.execute('DELETE FROM knowledge_gaps WHERE term LIKE ?', [`${tag}:%`]);
      await database.execute('DELETE FROM chat_sessions WHERE user_id = ? AND title LIKE ?', [admin.id, `${tag}%`]);
      await database.execute('DELETE FROM platform_settings WHERE `key` LIKE ?', [`${tag}:%`]);
      await database.execute('DELETE FROM platform_settings WHERE `key` = ?', [`user_preferences:${admin.id}`]);
    } finally {
      await platform.close();
    }
  });
  return { database, admin, theme, tag };
}

test('platform settings round-trip values, overwrite scalars and fall back for missing keys', { skip: !databaseName }, async (t) => {
  const { database } = await openStore(t, 'pstore-set');
  await database.savePlatformSettingAsync('pstore-set:config', { nested: { enabled: true }, rows: 3 });
  const loaded = await database.getPlatformSettingAsync('pstore-set:config');
  assert.deepEqual(loaded.value, { nested: { enabled: true }, rows: 3 });
  assert.ok(loaded.updatedAt);

  await database.savePlatformSettingAsync('pstore-set:config', 'plain-scalar');
  assert.equal((await database.getPlatformSettingAsync('pstore-set:config')).value, 'plain-scalar');

  assert.equal(await database.getPlatformSettingAsync('pstore-set:missing', 'fallback'), 'fallback');
  assert.equal(await database.getPlatformSettingAsync('pstore-set:missing'), null);
});

test('user preferences merge patches and stay isolated per user', { skip: !databaseName }, async (t) => {
  const { database, admin, theme } = await openStore(t, 'prefs');
  const other = await database.userRepository.saveUserAsync({
    username: 'pstore_prefs_other', displayName: 'Other', role: 'ANALYST', status: 1, attributes: {},
  });
  t.after(async () => {
    await database.execute('DELETE FROM platform_settings WHERE `key` = ?', [`user_preferences:${other.id}`]);
  });

  const first = await database.saveUserPreferencesAsync(admin.id, { chatDensity: 'compact', themeId: theme.id });
  assert.equal(first.chatDensity, 'compact');
  const merged = await database.saveUserPreferencesAsync(admin.id, { extra: true });
  assert.equal(merged.chatDensity, 'compact');
  assert.equal(merged.extra, true);

  const otherPrefs = await database.getUserPreferencesAsync(other.id);
  assert.deepEqual(otherPrefs, {});
  await database.saveUserPreferencesAsync(other.id, { chatDensity: 'detailed' });
  assert.equal((await database.getUserPreferencesAsync(other.id)).chatDensity, 'detailed');
  assert.equal((await database.getUserPreferencesAsync(admin.id)).chatDensity, 'compact');
});

test('knowledge gap recording dedupes by term and walks the dismiss/resolve/reopen states', { skip: !databaseName }, async (t) => {
  const { database, tag } = await openStore(t, 'gaps');
  const term = `${tag}:华东销售额口径`;
  const first = await database.recordKnowledgeGapAsync({ term, kind: 'QUESTION', source: 'ASK', context: { question: 'q1' } });
  assert.equal(first.count, 1);
  const again = await database.recordKnowledgeGapAsync({ term, kind: 'QUESTION', source: 'AGENT', context: { question: 'q2' } });
  assert.equal(again.count, 2);
  assert.equal(again.source, 'AGENT');

  const open = await database.listKnowledgeGapsAsync({ includeClosed: false });
  assert.ok(open.some((gap) => gap.term === term && Number(gap.count) === 2));

  const dismissed = await database.updateKnowledgeGapAsync(first.id, { dismissed: true, resolution: { note: '口径已确认' } });
  assert.equal(dismissed.dismissed, true);
  assert.equal((await database.listKnowledgeGapsAsync({ includeClosed: false })).some((gap) => gap.term === term), false);

  const resolved = await database.updateKnowledgeGapAsync(first.id, { resolved: true, resolution: { note: '已解决' } });
  assert.equal(resolved.resolved, true);
  const reopened = await database.updateKnowledgeGapAsync(first.id, { dismissed: false, resolved: false });
  assert.equal(reopened.dismissed, false);
  assert.equal(reopened.resolved, false);
});

test('MCP API key lifecycle lists, parses scopes and excludes revoked keys', { skip: !databaseName }, async (t) => {
  const { database, admin, tag } = await openStore(t, 'mcpkey');
  const created = await database.createMcpApiKeyAsync({
    keyId: `${tag}:k1`, keyHash: `hash-${tag}-k1`, name: 'acceptance key',
    tenantId: 'acceptance', createdBy: admin.id, scopes: ['mcp:read', 'mcp:query'],
    createdAt: '2026-12-08T00:00:00.000Z',
  });
  assert.equal(created.keyId, `${tag}:k1`);
  assert.equal(created.tenantId, 'acceptance');

  const byHash = await database.getMcpApiKeyByHashAsync(`hash-${tag}-k1`);
  assert.equal(byHash.name, 'acceptance key');
  assert.deepEqual(byHash.scopes, ['mcp:read', 'mcp:query']);
  assert.equal(byHash.revoked, false);
  assert.equal(await database.getMcpApiKeyByHashAsync('hash-missing'), null);

  const listed = await database.listMcpApiKeysAsync();
  const mine = listed.filter((key) => key.keyId === `${tag}:k1`);
  assert.equal(mine.length, 1);
  assert.equal(await database.revokeMcpApiKeyAsync(`${tag}:k1`), true);
  assert.equal(await database.revokeMcpApiKeyAsync(`${tag}:k1`), false);
  assert.equal(await database.getMcpApiKeyByHashAsync(`hash-${tag}-k1`), null);
});

test('MCP query contracts round-trip object payloads and freeze status', { skip: !databaseName }, async (t) => {
  const { database, admin, theme, tag } = await openStore(t, 'mcpct');
  const contractId = `${tag}:c1`;
  await database.saveMcpQueryContract({
    contractId, tenantId: 'acceptance', userId: admin.id, themeId: theme.id,
    sourceType: 'BUSINESS_DATASET', datasetId: '42', indicatorId: null,
    contractJson: { metrics: ['amount'], dimensions: ['region'], freeze: true },
    status: 'FROZEN', expiresAt: null,
  });
  const loaded = await database.getMcpQueryContractAsync(contractId);
  assert.equal(loaded.tenantId, 'acceptance');
  assert.deepEqual(loaded.contractJson, { metrics: ['amount'], dimensions: ['region'], freeze: true });
  assert.equal(loaded.status, 'FROZEN');
  assert.equal(await database.getMcpQueryContractAsync(`${tag}:missing`), null);
});

test('chat session and message CRUD keeps ordering, patch semantics and cascade delete', { skip: !databaseName }, async (t) => {
  const { database, admin, theme, tag } = await openStore(t, 'chat');
  const session = await database.createChatSessionAsync({
    userId: admin.id, themeId: theme.id, title: `  ${tag} 会话  `, modelId: null,
  });
  assert.equal(session.title, `${tag} 会话`);
  assert.equal(session.messageCount, 0);

  await database.appendChatMessageAsync({ sessionId: session.id, userId: admin.id, role: 'user', content: '问题' });
  await database.appendChatMessageAsync({ sessionId: session.id, userId: admin.id, role: 'assistant', content: '回答', result: { ok: true } });
  const messages = await database.listChatMessagesAsync(session.id, admin.id, 10);
  assert.deepEqual(messages.map((message) => message.role), ['user', 'assistant']);
  assert.deepEqual(messages[1].result, { ok: true });

  const patched = await database.updateChatSessionAsync(session.id, {
    title: '改名后的会话', modelId: 7, codexThreadId: 'thread-1',
  });
  assert.equal(patched.title, '改名后的会话');
  assert.equal(patched.modelId, 7);
  assert.equal(patched.codexThreadId, 'thread-1');
  // 未传 modelId 时保持原值（COALESCE 语义）
  const again = await database.updateChatSessionAsync(session.id, { title: '再次改名' });
  assert.equal(again.modelId, 7);

  assert.equal(await database.deleteChatSessionAsync(session.id, admin.id), true);
  assert.equal(await database.getChatSessionAsync(session.id), null);
  const remaining = await database.query('SELECT COUNT(*) AS n FROM chat_messages WHERE session_id = ?', [session.id]);
  assert.equal(Number(remaining[0].n), 0);
});
