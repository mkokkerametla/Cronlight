-- Cronlight audit trail (SQLite), kept when AddCronlightAudit stores events in the database. {TABLE} is the audit table
-- name, by default the Quartz table prefix + CRONLIGHT_AUDIT, e.g. QRTZ_CRONLIGHT_AUDIT.
-- {NAME} is the same name without a schema and {SCHEMA} the schema with its dot (e.g. "main.") or
-- nothing: SQLite puts the schema on the index name, not on the table it indexes.
CREATE TABLE {TABLE} (
    ID INTEGER PRIMARY KEY AUTOINCREMENT,
    SCHED_NAME TEXT NOT NULL,
    -- When the change was made, in UTC ticks, as Quartz stores times
    EVENT_TIME BIGINT NOT NULL,
    CHANGED_BY TEXT NOT NULL,
    -- create, update, pause, resume, trigger, cancel, delete, pause-group, import and the rest (see docs/audit.md)
    ACTION_NAME TEXT NOT NULL,
    -- Empty for a change to a whole group (JOB_NAME) or to the whole scheduler (both)
    JOB_GROUP TEXT NOT NULL,
    JOB_NAME TEXT NOT NULL,
    -- 1 when the change was made, 0 when it was refused or failed
    SUCCEEDED INTEGER NOT NULL,
    STATUS_CODE INTEGER NOT NULL,
    ERROR TEXT NULL,
    -- What changed, as JSON: field, then before and after; secret values are already masked
    CHANGES TEXT NULL,
    -- How it was asked for: NULL for the dashboard or its API, mcp for an MCP client
    VIA TEXT NULL
);
CREATE INDEX {SCHEMA}IDX_{NAME}_ID ON {NAME} (SCHED_NAME, ID);
CREATE INDEX {SCHEMA}IDX_{NAME}_JOB ON {NAME} (SCHED_NAME, JOB_GROUP, JOB_NAME, ID);
CREATE INDEX {SCHEMA}IDX_{NAME}_USER ON {NAME} (SCHED_NAME, CHANGED_BY, ID);
CREATE INDEX {SCHEMA}IDX_{NAME}_TIME ON {NAME} (EVENT_TIME);
