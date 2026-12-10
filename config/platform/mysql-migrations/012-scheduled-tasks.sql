CREATE TABLE IF NOT EXISTS scheduled_tasks (
  id VARCHAR(64) PRIMARY KEY, user_id BIGINT NOT NULL, theme_id BIGINT NOT NULL, model_id BIGINT,
  title VARCHAR(255) NOT NULL, question LONGTEXT NOT NULL, schedule_json LONGTEXT NOT NULL,
  enabled BIGINT NOT NULL DEFAULT 1, next_run_at VARCHAR(32) NOT NULL,
  lease_owner VARCHAR(64), lease_until VARCHAR(32), request_key VARCHAR(128),
  source_session_id BIGINT, last_status VARCHAR(32), last_run_at VARCHAR(32),
  deleted_at VARCHAR(32), created_at VARCHAR(32) NOT NULL, updated_at VARCHAR(32) NOT NULL,
  UNIQUE KEY uq_scheduled_tasks_request (user_id, request_key),
  INDEX idx_scheduled_tasks_due (enabled, next_run_at)
);
-- STATEMENT
CREATE TABLE IF NOT EXISTS scheduled_task_runs (
  id VARCHAR(64) PRIMARY KEY, task_id VARCHAR(64) NOT NULL, user_id BIGINT NOT NULL,
  trigger_type VARCHAR(32) NOT NULL, scheduled_at VARCHAR(32) NOT NULL, started_at VARCHAR(32) NOT NULL,
  finished_at VARCHAR(32), status VARCHAR(32) NOT NULL, session_id BIGINT, message_id BIGINT,
  trace_id VARCHAR(128), summary LONGTEXT, error_message LONGTEXT,
  INDEX idx_scheduled_task_runs_owner (user_id, task_id, started_at)
);
