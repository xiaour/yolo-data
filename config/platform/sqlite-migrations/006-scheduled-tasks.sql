CREATE TABLE IF NOT EXISTS scheduled_tasks (
  id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, theme_id INTEGER NOT NULL, model_id INTEGER,
  title TEXT NOT NULL, question TEXT NOT NULL, schedule_json TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1, next_run_at TEXT NOT NULL,
  lease_owner TEXT, lease_until TEXT, request_key TEXT,
  source_session_id INTEGER, last_status TEXT, last_run_at TEXT,
  deleted_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE(user_id, request_key)
);
-- STATEMENT
CREATE INDEX IF NOT EXISTS idx_scheduled_tasks_due ON scheduled_tasks(enabled, next_run_at);
-- STATEMENT
CREATE TABLE IF NOT EXISTS scheduled_task_runs (
  id TEXT PRIMARY KEY, task_id TEXT NOT NULL, user_id INTEGER NOT NULL,
  trigger_type TEXT NOT NULL, scheduled_at TEXT NOT NULL, started_at TEXT NOT NULL,
  finished_at TEXT, status TEXT NOT NULL, session_id INTEGER, message_id INTEGER,
  trace_id TEXT, summary TEXT, error_message TEXT
);
-- STATEMENT
CREATE INDEX IF NOT EXISTS idx_scheduled_task_runs_owner ON scheduled_task_runs(user_id, task_id, started_at);
