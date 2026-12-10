import crypto from 'node:crypto';
import { nextScheduledTime } from './scheduledTaskSchedule.js';

const COLUMNS = `id, user_id AS userId, theme_id AS themeId, model_id AS modelId,
 title, question, schedule_json AS scheduleJson, enabled, next_run_at AS nextRunAt,
 lease_owner AS leaseOwner, lease_until AS leaseUntil, source_session_id AS sourceSessionId,
 last_status AS lastStatus, last_run_at AS lastRunAt, created_at AS createdAt, updated_at AS updatedAt`;
function map(row) {
  if (!row) return null;
  const { scheduleJson, leaseOwner, ...item } = row;
  return { ...item, userId: Number(item.userId), themeId: Number(item.themeId), modelId: item.modelId ? Number(item.modelId) : null,
    enabled: Boolean(Number(item.enabled)), schedule: JSON.parse(scheduleJson), running: Boolean(leaseOwner) };
}

export class ScheduledTaskRepository {
  constructor(database) { this.db = database; }

  async list(userId, { page = 1, pageSize = 20, keyword = '' } = {}) {
    page = Math.max(1, Math.floor(Number(page) || 1));
    pageSize = Math.max(1, Math.min(100, Math.floor(Number(pageSize) || 20)));
    const where = 'user_id=? AND deleted_at IS NULL' + (keyword ? ' AND (title LIKE ? OR question LIKE ?)' : '');
    const values = [Number(userId), ...(keyword ? ['%' + keyword.slice(0, 100) + '%', '%' + keyword.slice(0, 100) + '%'] : [])];
    const [count] = await this.db.query('SELECT COUNT(*) AS total FROM scheduled_tasks WHERE ' + where, values);
    const rows = await this.db.query('SELECT ' + COLUMNS + ' FROM scheduled_tasks WHERE ' + where + ' ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?', [...values, pageSize, (page - 1) * pageSize]);
    return { items: rows.map(map), total: Number(count.total), page, pageSize };
  }

  async get(id, userId) {
    const [row] = await this.db.query('SELECT ' + COLUMNS + ' FROM scheduled_tasks WHERE id=? AND user_id=? AND deleted_at IS NULL', [String(id), Number(userId)]);
    return map(row);
  }

  async byRequest(key, userId) {
    if (!key) return null;
    const [row] = await this.db.query('SELECT ' + COLUMNS + ' FROM scheduled_tasks WHERE request_key=? AND user_id=? AND deleted_at IS NULL', [key, Number(userId)]);
    return map(row);
  }

  async save(input, id = null, now = new Date()) {
    const stamp = now.toISOString();
    if (id) {
      const result = await this.db.execute(`UPDATE scheduled_tasks SET theme_id=?, model_id=?, title=?, question=?, schedule_json=?,
        enabled=?, next_run_at=?, updated_at=? WHERE id=? AND user_id=? AND deleted_at IS NULL AND lease_owner IS NULL`,
      [input.themeId, input.modelId, input.title, input.question, JSON.stringify(input.schedule), input.enabled ? 1 : 0,
        nextScheduledTime(input.schedule, now), stamp, id, input.userId]);
      if (!Number(result.affectedRows)) throw Object.assign(new Error('任务执行中，请稍后编辑'), { statusCode: 409 });
    } else {
      id = crypto.randomUUID();
      await this.db.execute(`INSERT INTO scheduled_tasks (id,user_id,theme_id,model_id,title,question,schedule_json,enabled,next_run_at,
        request_key,source_session_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [id, input.userId, input.themeId, input.modelId, input.title, input.question, JSON.stringify(input.schedule), input.enabled ? 1 : 0,
        nextScheduledTime(input.schedule, now), input.requestKey ?? null, input.sourceSessionId ?? null, stamp, stamp]);
    }
    return this.get(id, input.userId);
  }

  async remove(id, userId, now = new Date()) {
    const result = await this.db.execute('UPDATE scheduled_tasks SET enabled=0, deleted_at=?, updated_at=? WHERE id=? AND user_id=? AND deleted_at IS NULL', [now.toISOString(), now.toISOString(), id, Number(userId)]);
    return Boolean(Number(result.affectedRows));
  }

  async setEnabled(task, enabled, now = new Date()) {
    await this.db.execute('UPDATE scheduled_tasks SET enabled=?,next_run_at=?,updated_at=? WHERE id=? AND user_id=? AND deleted_at IS NULL',
      [enabled ? 1 : 0, nextScheduledTime(task.schedule, now), now.toISOString(), task.id, task.userId]);
    return this.get(task.id, task.userId);
  }

  async due(now, limit = 10) {
    const rows = await this.db.query('SELECT ' + COLUMNS + ' FROM scheduled_tasks WHERE enabled=1 AND deleted_at IS NULL AND next_run_at<=? AND lease_owner IS NULL ORDER BY next_run_at LIMIT ?', [now.toISOString(), limit]);
    return rows.map(map);
  }

  async claim(task, trigger, now = new Date(), ttlMs = 120000) {
    const runId = crypto.randomUUID();
    const scheduledAt = trigger === 'SCHEDULED' ? task.nextRunAt : now.toISOString();
    const scheduled = trigger === 'SCHEDULED' ? ' AND enabled=1 AND next_run_at=?' : '';
    const result = await this.db.execute(`UPDATE scheduled_tasks SET lease_owner=?,lease_until=?,last_status='RUNNING',last_run_at=?,next_run_at=?
      WHERE id=? AND user_id=? AND updated_at=? AND deleted_at IS NULL AND lease_owner IS NULL` + scheduled,
    [runId, new Date(+now + ttlMs).toISOString(), now.toISOString(), trigger === 'SCHEDULED' || task.nextRunAt <= now.toISOString() ? nextScheduledTime(task.schedule, now) : task.nextRunAt,
      task.id, task.userId, task.updatedAt, ...(trigger === 'SCHEDULED' ? [task.nextRunAt] : [])]);
    if (!Number(result.affectedRows)) return null;
    try {
      await this.db.execute(`INSERT INTO scheduled_task_runs (id,task_id,user_id,trigger_type,scheduled_at,started_at,status)
        VALUES (?,?,?,?,?,?,'RUNNING')`, [runId, task.id, task.userId, trigger, scheduledAt, now.toISOString()]);
    } catch (error) {
      await this.db.execute('UPDATE scheduled_tasks SET lease_owner=NULL,lease_until=NULL WHERE id=? AND lease_owner=?', [task.id, runId]);
      throw error;
    }
    return runId;
  }

  async heartbeat(taskId, runId, now = new Date()) {
    const result = await this.db.execute('UPDATE scheduled_tasks SET lease_until=? WHERE id=? AND lease_owner=?', [new Date(+now + 120000).toISOString(), taskId, runId]);
    return Boolean(Number(result.affectedRows));
  }

  async complete(task, runId, outcome, now = new Date()) {
    const result = await this.db.execute(`UPDATE scheduled_task_runs SET status=?,finished_at=?,session_id=?,message_id=?,trace_id=?,summary=?,error_message=?
      WHERE id=? AND user_id=? AND status='RUNNING'`, [outcome.status, now.toISOString(), outcome.sessionId ?? null, outcome.messageId ?? null,
      outcome.traceId ?? null, String(outcome.summary ?? '').slice(0, 8000), String(outcome.error ?? '').slice(0, 2000), runId, task.userId]);
    if (Number(result.affectedRows)) await this.db.execute('UPDATE scheduled_tasks SET lease_owner=NULL,lease_until=NULL,last_status=? WHERE id=? AND lease_owner=?', [outcome.status, task.id, runId]);
  }

  async recoverExpired(now = new Date()) {
    const rows = await this.db.query('SELECT id,lease_owner AS owner FROM scheduled_tasks WHERE lease_owner IS NOT NULL AND lease_until<=?', [now.toISOString()]);
    for (const row of rows) {
      await this.db.execute(`UPDATE scheduled_task_runs SET status='INTERRUPTED',finished_at=?,error_message=? WHERE id=? AND status='RUNNING'
        AND EXISTS (SELECT 1 FROM scheduled_tasks WHERE id=? AND lease_owner=? AND lease_until<=?)`,
      [now.toISOString(), '执行租约过期，服务可能重启；本次不自动重复执行', row.owner, row.id, row.owner, now.toISOString()]);
      await this.db.execute("UPDATE scheduled_tasks SET lease_owner=NULL,lease_until=NULL,last_status='INTERRUPTED' WHERE id=? AND lease_owner=? AND lease_until<=?", [row.id, row.owner, now.toISOString()]);
    }
  }

  async runs(taskId, userId, page = 1) {
    page = Math.max(1, Math.floor(Number(page) || 1));
    const [count] = await this.db.query('SELECT COUNT(*) AS total FROM scheduled_task_runs WHERE task_id=? AND user_id=?', [taskId, Number(userId)]);
    const items = await this.db.query(`SELECT id,task_id AS taskId,trigger_type AS triggerType,scheduled_at AS scheduledAt,started_at AS startedAt,
      finished_at AS finishedAt,status,session_id AS sessionId,message_id AS messageId,trace_id AS traceId,summary,error_message AS error
      FROM scheduled_task_runs WHERE task_id=? AND user_id=? ORDER BY started_at DESC,id DESC LIMIT 20 OFFSET ?`, [taskId, Number(userId), (page - 1) * 20]);
    return { items, page, pageSize: 20, total: Number(count.total) };
  }
}
