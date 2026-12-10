import crypto from 'node:crypto';
import { validateLocalIndicator } from './localIndicatorValidation.js';
import { attachSqliteAsyncStore } from './sqliteAsyncStore.js';
function nowIso() {
  return new Date().toISOString();
}

function parseJson(value, fallback) {
  if (value === null || value === undefined || value === '') {
    return fallback;
  }
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

export class LocalIndicatorRepository {
  constructor(db, asyncStore = db) {
    this.db = db;
    this.asyncStore = typeof asyncStore.query === 'function'
      ? asyncStore
      : attachSqliteAsyncStore({}, db);
  }

  async save(payload, id = null) {
    payload = validateLocalIndicator(payload);
    const indicatorId = id
      ? String(id).trim()
      : `local:${crypto.randomUUID()}`;
    if (!indicatorId.startsWith('local:')) {
      throw Object.assign(new Error('local indicator id must use the local: prefix'), { statusCode: 400 });
    }
    const name = String(payload.name ?? '').trim();
    const timestamp = nowIso();
    const spec = payload.raw.semanticDefinition;
    const metrics = spec.metrics.map(metric => ({
      metricName: name,
      metricBizName: metric.field,
      aggregator: metric.aggregator,
      ...(metric.unit ? { unit: metric.unit } : {}),
    }));
    const dimensions = spec.allowedDimensions.map(field => ({
      dimensionName: field,
      dimensionBizName: field,
    }));
    const indicator = {
      id: indicatorId,
      name,
      description: String(payload.description ?? '').trim(),
      status: payload.status === 0 ? 0 : 1,
      metrics,
      dimensions,
      models: [],
      raw: {
        semanticDefinition: spec,
        localManaged: true,
      },
    };
    const upsertSql = this.asyncStore.backend === 'mysql' ? `
      INSERT INTO local_indicators (
        id, name, biz_name, type_id, type_name, indicator_level,
        business_caliber, description, owner, department, status,
        metrics_json, dimensions_json, models_json, raw_json, synced_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        name = VALUES(name), description = VALUES(description), status = VALUES(status),
        raw_json = VALUES(raw_json), updated_at = VALUES(updated_at)
    ` : `
      INSERT INTO local_indicators (
        id, name, biz_name, type_id, type_name, indicator_level,
        business_caliber, description, owner, department, status,
        metrics_json, dimensions_json, models_json, raw_json, synced_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        description = excluded.description,
        status = excluded.status,
        raw_json = excluded.raw_json,
        updated_at = excluded.updated_at
    `;
    await this.asyncStore.execute(upsertSql, [
      indicatorId,
      indicator.name,
      '',
      '',
      '',
      'ATOMIC',
      '',
      indicator.description,
      '',
      '',
      indicator.status,
      '[]',
      '[]',
      '[]',
      JSON.stringify(indicator.raw),
      timestamp,
      timestamp,
    ]);
    return this.getAsync(indicatorId);
  }

  async getAsync(id) {
    const [row] = await this.asyncStore.query(`
      SELECT id, name, description, status, raw_json AS rawJson,
             synced_at AS syncedAt, updated_at AS updatedAt
      FROM local_indicators WHERE id = ?
    `, [String(id)]);
    return this.mapRow(row);
  }

  async deleteAsync(id) {
    const result = await this.asyncStore.execute('DELETE FROM local_indicators WHERE id = ?', [String(id)]);
    return Number(result.affectedRows) > 0;
  }

  async listAsync({ keyword = '', limit = 500, enabledOnly = false } = {}) {
    const normalizedKeyword = String(keyword).trim().toLowerCase();
    const rows = await this.asyncStore.query(`SELECT id, name, description, status,
      raw_json AS rawJson, synced_at AS syncedAt,
      updated_at AS updatedAt FROM local_indicators WHERE (? = 0 OR status = 1) ORDER BY name`, [enabledOnly ? 1 : 0]);
    return rows.map((row) => this.mapRow(row)).filter(Boolean)
      .filter((item) => !normalizedKeyword || [item.name, item.description,
        ...(item.raw.semanticDefinition.aliases ?? [])].some((value) => String(value ?? '').toLowerCase().includes(normalizedKeyword)))
      .slice(0, Math.max(1, Math.min(Number(limit) || 500, 2000)));
  }

  async countAsync() {
    return (await this.listAsync({ limit: 2000 })).length;
  }

  mapRow(row) {
    if (!row) {
      return null;
    }
    const raw = parseJson(row.rawJson, {});
    const spec = raw.semanticDefinition;
    if (!spec || spec.schemaVersion !== 1) return null;
    const metrics = (spec.metrics ?? []).map(metric => ({
      metricName: row.name,
      metricBizName: metric.field,
      aggregator: metric.aggregator,
      ...(metric.unit ? { unit: metric.unit } : {}),
    }));
    const dimensions = (spec.allowedDimensions ?? []).map(field => ({
      dimensionName: field,
      dimensionBizName: field,
    }));
    return { id: row.id, name: row.name, description: row.description ?? '', status: Number(row.status),
      metrics, dimensions, models: [], raw,
      syncedAt: row.syncedAt, updatedAt: row.updatedAt };
  }
}
