// Parity coverage for the async platform store domains that only run on the
// MySQL backend (platform settings, user preferences, knowledge gaps, MCP
// API keys and query contracts, chat sessions/messages). Skipped unless a
// live MySQL is provided via YOLO_MYSQL_UPLOAD_TEST_*; CI runs it in the
// "MySQL persistence acceptance" job.
//
// 连接池策略：整个文件共享同一个 store（文件级 before/after），避免每个用例
// 反复销毁/重建 knex 连接池（重建窗口期会出现 connection acquisition 失败）。
// 各用例用独立前缀的行级清理保证互不干扰。
import assert from 'node:assert/strict';
import test, { before, after } from 'node:test';
import { initializePlatformDatabase } from '../src/platformDatabase.js';

const databaseName = process.env.YOLO_MYSQL_UPLOAD_TEST_DATABASE;
const TAG = 'pstest';

function mysqlConfig() {
  return {
    host: process.env.YOLO_MYSQL_UPLOAD_TEST_HOST ?? '127.0.0.1',
    port: Number(process.env.YOLO_MYSQL_UPLOAD_TEST_PORT ?? 3306), database: databaseName,
    user: process.env.YOLO_MYSQL_UPLOAD_TEST_USER ?? 'root',
    password: process.env.YOLO_MYSQL_UPLOAD_TEST_PASSWORD ?? 'test',
    connectionLimit: 6,
  };
}

let platform;
let database;
let admin;
let theme;

before(async () => {
  if (!databaseName) return;
  platform = await initializePlatformDatabase({ backend: 'mysql', mysql: mysqlConfig() });
  database = platform.database;
  admin = (await database.listUsersAsync()).find((item) => item.username === 'admin');
  [theme] = await database.listThemesAsync();
});

after(async () => {
  if (!databaseName) return;
  try {
    await database.execute('DELETE FROM mcp_query_contracts WHERE contract_id LIKE ?', [`${TAG}:%`]);
    await database.execute('DELETE FROM mcp_api_keys WHERE key_id LIKE ?', [`${TAG}:%`]);
    await database.execute('DELETE FROM knowledge_gaps WHERE term LIKE ?', [`${TAG}:%`]);
    await database.execute('DELETE FROM chat_sessions WHERE user_id = ? AND title LIKE ?', [admin.id, `${TAG}%`]);
    await database.execute('DELETE FROM platform_settings WHERE `key` LIKE ?', [`${TAG}:%`]);
    await database.execute('DELETE FROM platform_settings WHERE `key` = ?', [`user_preferences:${admin.id}`]);
    await database.execute('DELETE FROM app_users WHERE username = ?', [`${TAG}_other`]);
  } finally {
    await platform.close();
  }
});

test('platform settings round-trip values, overwrite scalars and describe missing keys', async (t) => {
  if (!databaseName) return t.skip();
  await database.savePlatformSettingAsync(`${TAG}:config`, { nested: { enabled: true }, rows: 3 });
  const loaded = await database.getPlatformSettingAsync(`${TAG}:config`);
  assert.deepEqual(loaded.value, { nested: { enabled: true }, rows: 3 });
  assert.ok(loaded.updatedAt);

  await database.savePlatformSettingAsync(`${TAG}:config`, 'plain-scalar');
  assert.equal((await database.getPlatformSettingAsync(`${TAG}:config`)).value, 'plain-scalar');

  // store 对缺失键的契约：有 fallback 时返回包装对象（key/value/updatedAt）
  const withFallback = await database.getPlatformSettingAsync(`${TAG}:missing`, 'fallback');
  assert.deepEqual(withFallback, {
    key: `${TAG}:missing`,
    updatedAt: null,
    value: 'fallback',
  });
  // 无 fallback 时返回 null
  assert.equal(await database.getPlatformSettingAsync(`${TAG}:missing`), null);
});

test('user preferences merge patches and stay isolated per user', async (t) => {
  if (!databaseName) return t.skip();
  const other = await database.userRepository.saveUserAsync({
    username: `${TAG}_other`, displayName: `${TAG} other`, role: 'ANALYST', status: 1, attributes: {},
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

test('knowledge gap recording dedupes by term and walks the dismiss/resolve/reopen states', async (t) => {
  if (!databaseName) return t.skip();
  const term = `${TAG}:华东销售额口径`;
  const first = await database.recordKnowledgeGapAsync({ term, kind: 'QUESTION', source: 'ASK', context: { question: 'q1' } });
  assert.equal(Number(first.count), 1);
  const again = await database.recordKnowledgeGapAsync({ term, kind: 'QUESTION', source: 'AGENT', context: { question: 'q2' } });
  assert.equal(Number(again.count), 2);
  assert.equal(again.source, 'AGENT');

  const open = await database.listKnowledgeGapsAsync({ includeClosed: false });
  assert.ok(open.some((gap) => gap.term === term && Number(gap.count) === 2));

  const dismissed = await database.updateKnowledgeGapAsync(Number(first.id), { dismissed: true, resolution: { note: '口径已确认' } });
  assert.equal(Number(dismissed.dismissed), 1);
  assert.equal((await database.listKnowledgeGapsAsync({ includeClosed: false })).some((gap) => gap.term === term), false);

  const resolved = await database.updateKnowledgeGapAsync(Number(first.id), { resolved: true, resolution: { note: '已解决' } });
  assert.equal(Number(resolved.resolved), 1);
  const reopened = await database.updateKnowledgeGapAsync(Number(first.id), { dismissed: false, resolved: false });
  assert.equal(Number(reopened.dismissed), 0);
  assert.equal(Number(reopened.resolved), 0);
});

test('MCP API key lifecycle lists, parses scopes and excludes revoked keys', async (t) => {
  if (!databaseName) return t.skip();
  const created = await database.createMcpApiKeyAsync({
    keyId: `${TAG}:k1`, keyHash: `hash-${TAG}-k1`, name: 'acceptance key',
    tenantId: 'acceptance', createdBy: admin.id, scopes: ['mcp:read', 'mcp:query'],
    createdAt: '2026-12-08T00:00:00.000Z',
  });
  assert.equal(created.keyId, `${TAG}:k1`);
  assert.equal(created.tenantId, 'acceptance');

  const byHash = await database.getMcpApiKeyByHashAsync(`hash-${TAG}-k1`);
  assert.equal(byHash.name, 'acceptance key');
  assert.deepEqual(byHash.scopes, ['mcp:read', 'mcp:query']);
  // store 返回原始 BIGINT（未做布尔归一），断言数值语义
  assert.equal(Number(byHash.revoked), 0);
  assert.equal(await database.getMcpApiKeyByHashAsync('hash-missing'), null);

  const listed = await database.listMcpApiKeysAsync();
  const mine = listed.filter((key) => key.keyId === `${TAG}:k1`);
  assert.equal(mine.length, 1);
  await database.revokeMcpApiKeyAsync(`${TAG}:k1`);
  // 吊销的返回值随驱动语义变化（变更行数 vs 匹配行数）；断言可观察状态：
  assert.equal(await database.getMcpApiKeyByHashAsync(`hash-${TAG}-k1`), null);
  const listedAfter = await database.listMcpApiKeysAsync();
  const revokedEntry = listedAfter.find((key) => key.keyId === `${TAG}:k1`);
  assert.ok(revokedEntry, '吊销后记录仍保留');
  assert.equal(Number(revokedEntry.revoked), 1, '吊销标记为已吊销');
});

test('MCP query contracts round-trip object payloads and freeze status', async (t) => {
  if (!databaseName) return t.skip();
  const contractId = `${TAG}:c1`;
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
  assert.equal(await database.getMcpQueryContractAsync(`${TAG}:missing`), null);
});

test('chat session and message CRUD keeps ordering, patch semantics and cascade delete', async (t) => {
  if (!databaseName) return t.skip();
  const session = await database.createChatSessionAsync({
    userId: admin.id, themeId: theme.id, title: `  ${TAG} 会话  `, modelId: null,
  });
  assert.equal(session.title, `${TAG} 会话`);
  assert.equal(session.messageCount, 0);

  await database.appendChatMessageAsync({ sessionId: session.id, userId: admin.id, role: 'user', content: '问题' });
  await database.appendChatMessageAsync({ sessionId: session.id, userId: admin.id, role: 'assistant', content: '回答', result: { ok: true } });
  const messages = await database.listChatMessagesAsync(session.id, admin.id, 10);
  // LEFT JOIN 会附带 artifact 元数据列（无产物时为 null），断言关注业务字段
  assert.deepEqual(messages.map((message) => [message.role, message.content]), [['user', '问题'], ['assistant', '回答']]);
  // MySQL 存储会为每条消息附加 LEFT JOIN 的产物字段（无产物时为 null）
  assert.equal(messages[1].result.ok, true);

  const patched = await database.updateChatSessionAsync(session.id, {
    title: '改名后的会话', modelId: 7, codexThreadId: 'thread-1',
  });
  assert.equal(patched.title, '改名后的会话');
  assert.equal(Number(patched.modelId), 7);
  assert.equal(patched.codexThreadId, 'thread-1');
  // 未传 modelId 时保持原值（COALESCE 语义）
  const again = await database.updateChatSessionAsync(session.id, { title: '再次改名' });
  assert.equal(Number(again.modelId), 7);

  assert.equal(await database.deleteChatSessionAsync(session.id, admin.id), true);
  assert.equal(await database.getChatSessionAsync(session.id), null);
  const remaining = await database.query('SELECT COUNT(*) AS n FROM chat_messages WHERE session_id = ?', [session.id]);
  assert.equal(Number(remaining[0].n), 0);
});
