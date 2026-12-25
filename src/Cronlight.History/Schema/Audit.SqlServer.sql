-- Cronlight audit trail (SQL Server), kept when AddCronlightAudit stores events in the database. {TABLE} is the audit table
-- name, by default the Quartz table prefix + CRONLIGHT_AUDIT, e.g. QRTZ_CRONLIGHT_AUDIT.
-- {NAME} is the same name without a schema, used in index names.
CREATE TABLE {TABLE} (
    ID BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    SCHED_NAME NVARCHAR(120) NOT NULL,
    -- When the change was made, in UTC ticks, as Quartz stores times
    EVENT_TIME BIGINT NOT NULL,
    CHANGED_BY NVARCHAR(200) NOT NULL,
    -- create, update, pause, resume, trigger, cancel, delete, pause-group, import and the rest (see docs/audit.md)
    ACTION_NAME NVARCHAR(40) NOT NULL,
    -- Empty for a change to a whole group (JOB_NAME) or to the whole scheduler (both)
    JOB_GROUP NVARCHAR(200) NOT NULL,
    JOB_NAME NVARCHAR(200) NOT NULL,
    -- 1 when the change was made, 0 when it was refused or failed
    SUCCEEDED INT NOT NULL,
    STATUS_CODE INT NOT NULL,
    ERROR NVARCHAR(2000) NULL,
    -- What changed, as JSON: field, then before and after; secret values are already masked
    CHANGES NVARCHAR(MAX) NULL,
    -- How it was asked for: NULL for the dashboard or its API, mcp for an MCP client
    VIA NVARCHAR(40) NULL
);
CREATE INDEX IDX_{NAME}_ID ON {TABLE} (SCHED_NAME, ID);
CREATE INDEX IDX_{NAME}_JOB ON {TABLE} (SCHED_NAME, JOB_GROUP, JOB_NAME, ID);
CREATE INDEX IDX_{NAME}_USER ON {TABLE} (SCHED_NAME, CHANGED_BY, ID);
CREATE INDEX IDX_{NAME}_TIME ON {TABLE} (EVENT_TIME);
