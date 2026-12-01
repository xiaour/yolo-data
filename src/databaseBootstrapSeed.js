// SQLite 平台库的默认种子：把 config/bootstrap/default.json 中的用户、主题、
// 授权、行策略与可选资源写入空库，并初始化外部 Skill。与 MySQL 侧的
// platformBootstrapSeed.js 对应；通过 store 门面（db / getUserByUsername /
// saveTheme / seedSkills / ...）访问存储，不直接触碰底层句柄。
import { loadBootstrapConfig } from './platformBootstrapSeed.js';

export { loadBootstrapConfig };

function nowIso() {
  return new Date().toISOString();
}

function asJson(value) {
  return JSON.stringify(value ?? null);
}

function normalizeUserRole(value) {
  const role = String(value ?? '').trim().toUpperCase();
  return ['ADMIN', 'ANALYST'].includes(role) ? role : 'ANALYST';
}

export function seedPlatformDefaults(database, { seedBootstrapResources = false } = {}) {
    const timestamp = nowIso();
    const bootstrapMarker = 'bootstrap.defaults.initialized';
    const marker = database.db.prepare(
      'SELECT 1 FROM platform_settings WHERE key = ?',
    ).get(bootstrapMarker);
    if (marker) {
      return { createdUserIds: [], createdThemeIds: [] };
    }
    const existing = database.db.prepare('SELECT COUNT(*) AS count FROM app_users').get();
    if (Number(existing?.count ?? 0) > 0) {
      return { createdUserIds: [], createdThemeIds: [] };
    }
    const bootstrap = loadBootstrapConfig();
    const createdUserIds = new Set();
    const createdUsernames = new Set();
    const createdThemeIds = new Set();
    const createdThemeNames = new Set();
    const insertUser = database.db.prepare(`
      INSERT OR IGNORE INTO app_users
        (username, display_name, role, status, attributes_json, created_at, updated_at)
      VALUES (?, ?, ?, 1, ?, ?, ?)
    `);
    for (const user of bootstrap.users ?? []) {
      const username = String(user.username ?? '').trim();
      const result = insertUser.run(
        username,
        String(user.displayName ?? user.username ?? '').trim(),
        normalizeUserRole(user.role),
        asJson(user.attributes ?? {}),
        timestamp,
        timestamp,
      );
      if (result.changes > 0) {
        const created = database.getUserByUsername(username);
        if (created) createdUserIds.add(Number(created.id));
        createdUsernames.add(username);
      }
    }

    const insertTheme = database.db.prepare(`
      INSERT OR IGNORE INTO themes
        (name, description, system_prompt, indicator_ids_json, allowed_dimensions_json,
         default_chart, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
    `);
    for (const theme of bootstrap.themes ?? []) {
      const name = String(theme.name ?? '').trim();
      const result = insertTheme.run(
        name,
        String(theme.description ?? '').trim(),
        String(theme.systemPrompt ?? '').trim(),
        asJson(theme.indicatorIds ?? []),
        asJson(theme.allowedDimensions ?? []),
        String(theme.defaultChart ?? 'auto'),
        timestamp,
        timestamp,
      );
      if (result.changes > 0) {
        const created = database.db.prepare('SELECT id FROM themes WHERE name = ?').get(name);
        if (created) createdThemeIds.add(Number(created.id));
        createdThemeNames.add(name);
      }
    }

    const themes = database.listThemes();
    const grantTheme = database.db.prepare(`
      INSERT OR IGNORE INTO user_theme_grants
        (user_id, theme_id, can_query, can_manage)
      VALUES (?, ?, 1, ?)
    `);
    for (const grant of bootstrap.themeGrants ?? []) {
      const user = database.getUserByUsername(grant.username);
      const theme = themes.find((item) => item.name === grant.theme);
      if (user && theme && (
        createdUsernames.has(String(grant.username))
        || createdThemeNames.has(String(grant.theme))
      )) {
        grantTheme.run(user.id, theme.id, grant.canManage ? 1 : 0);
      }
    }

    database.seedSkills(themes, { initializeThemeIds: createdThemeIds });
    if (seedBootstrapResources) {
      database.seedBootstrapResources(bootstrap);
    }

    for (const policy of bootstrap.rowPolicies ?? []) {
      const user = database.getUserByUsername(policy.username);
      const theme = policy.theme
        ? themes.find((item) => item.name === policy.theme)
        : null;
      if (!user || (!createdUserIds.has(Number(user.id))
        && !createdThemeIds.has(Number(theme?.id)))) {
        continue;
      }
      database.createRowPolicy({
        userId: user.id,
        themeId: theme?.id ?? null,
        dimension: policy.dimension,
        operator: policy.operator ?? 'IN',
        values: policy.values ?? [],
        valueSource: policy.valueSource ?? 'FIXED',
        enabled: policy.enabled !== false,
      });
    }
    database.db.prepare(`
      INSERT OR IGNORE INTO platform_settings (key, value_json, updated_at)
      VALUES (?, 'true', ?)
    `).run(bootstrapMarker, timestamp);
    return {
      createdUserIds: [...createdUserIds],
      createdThemeIds: [...createdThemeIds],
    };
}

export function seedPlatformResources(database, bootstrap = {}) {
    const timestamp = nowIso();
    const models = Array.isArray(bootstrap.models) ? bootstrap.models : [];
    const insertModel = database.db.prepare(`
      INSERT OR IGNORE INTO models
        (name, provider, model_name, base_url, api_key_env,
         temperature, max_tokens, timeout_ms, max_tool_rounds,
         is_default, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const model of models) {
      const name = String(model.name ?? '').trim();
      const modelName = String(model.modelName ?? model.model ?? '').trim();
      if (!name || !modelName) continue;
      insertModel.run(
        name,
        String(model.provider ?? 'deepseek').trim().toLowerCase(),
        modelName,
        String(model.baseUrl ?? '').trim(),
        String(model.apiKeyEnv ?? '').trim(),
        Number(model.temperature ?? 0),
        Math.max(0, Number(model.maxTokens ?? 0) || 0),
        Math.max(1000, Number(model.timeoutMs ?? 60000) || 60000),
        Math.max(1, Number(model.maxToolRounds ?? 12) || 12),
        model.isDefault === true ? 1 : 0,
        Number(model.status ?? 1),
        timestamp,
        timestamp,
      );
    }

    const dataSources = Array.isArray(bootstrap.dataSources) ? bootstrap.dataSources : [];
    for (const source of dataSources) {
      const code = String(source.code ?? '').trim();
      if (!code || database.getDataSourceByCode(code)) continue;
      database.saveDataSource({
        code,
        name: String(source.name ?? code).trim(),
        dbType: source.dbType,
        host: source.host,
        port: source.port,
        databaseName: source.databaseName,
        username: source.username,
        encryptedPassword: source.encryptedPassword ?? '',
        options: source.options ?? {},
        status: source.status ?? 0,
      });
    }

    const datasets = Array.isArray(bootstrap.businessDatasets)
      ? bootstrap.businessDatasets
      : [];
    for (const definition of datasets) {
      const code = String(definition.code ?? '').trim();
      if (!code || database.getBusinessDatasetByCode(code)) continue;
      const source = database.getDataSourceByCode(definition.datasourceCode);
      if (!source) continue;
      const dataset = database.saveBusinessDataset({
        code,
        name: String(definition.name ?? code).trim(),
        description: String(definition.description ?? '').trim(),
        datasourceId: source.id,
        schemaName: String(definition.schemaName ?? '').trim(),
        primaryTable: String(definition.primaryTable ?? '').trim(),
        config: definition.config ?? {},
        status: definition.status ?? 0,
      });
      if (Array.isArray(definition.fields) && definition.fields.length > 0) {
        database.replaceDatasetFields(dataset.id, definition.fields);
      }
    }
  }
