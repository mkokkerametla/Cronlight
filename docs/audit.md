# Audit log

What is recorded for every change made through the dashboard or its API, how to keep it, and how to show it in the
dashboard.

Every change made through the dashboard or its API (create, edit, pause, resume, run now, cancel, delete,
pausing or resuming a group or the whole scheduler, [importing jobs](export-import.md#audit), and the actions of
[AI assistants](mcp.md#safety), with `Via` set to `mcp`) is
logged under the `Cronlight.Audit` category: who made it, the job, whether it succeeded, for creates
and edits what changed, and for runs with different data what was changed for that run. Refused attempts are logged as warnings with the reason, such as a cross-site
request or read-only mode. Requests turned away by the host's authorization policies before reaching
Cronlight are logged by ASP.NET Core instead. Secret values are never written: a changed secret shows as
`********`.

```text
Audit: alice@contoso.com update billing.invoices in Billing: succeeded (204) {"description":{"Before":"Weekly","After":"Daily"},"triggers":{"Before":"0 0 9 ? * MON (UTC)","After":"0 0 9 * * ? (UTC)"}}
```

The fields are structured (`User`, `AuditAction`, `JobGroup`, `JobName`, `Scheduler`, `AuditVia`, `AuditOutcome`, `StatusCode`),
so log tools such as Seq, Application Insights or Elasticsearch can filter on them. Control characters in them and in
the reason are escaped (a line break as `\n`), so a request for a scheduler or job named with a line break cannot
forge a line of the log. The changes are written as JSON. To keep events in your own store as well, register one or
more sinks:

```csharp
// Resolved per request, so scoped services such as a DbContext can be used
builder.Services.AddScoped<ICronlightAuditSink, MyAuditSink>();

class MyAuditSink(AuditDbContext db) : ICronlightAuditSink
{
    public async Task WriteAsync(CronlightAuditEvent e, CancellationToken ct) { /* e.User, e.Action, e.Changes, ... */ }
}
```

A sink that throws is logged as an error; the change itself has already been made and is not undone. Sinks get the
same escaped text as the log, since a sink that writes lines of text needs it too. They get the changes as they are:
line breaks are part of a description.

## In the dashboard

`AddCronlightAudit`, in the `Cronlight.Quartz.Dashboard.History` package, keeps the events so the dashboard can show
them: an **Activity** tab lists every change, newest first, and each job's panel lists its **Recent changes** under
its recent runs, so "who paused this, and when?" is answered where the question comes up.

```csharp
builder.Services.AddCronlightAudit(o =>
{
    o.Retention = TimeSpan.FromDays(180);   // default 90 days; null keeps everything
});
```

- **Activity tab.** Who made each change, what they did and to which job, and what changed, before → after. Filter
  by change (paused, edited, run now and so on), and click a user's name to see only their changes. A job's
  **All changes** link shows that job's changes there. Changes an AI assistant made through the
  [MCP server](mcp.md) say so.
- **A job's changes** include its group's and the whole scheduler's pauses and resumes, which change it too.
- **Storage.** By default events go into the Quartz database, in a table next to Quartz's own
  (`{prefix}CRONLIGHT_AUDIT`, e.g. `QRTZ_CRONLIGHT_AUDIT`), through the same provider and connection string as the
  job store, so every node of a cluster shows the same trail. Supported: SQL Server, PostgreSQL, MySQL and SQLite.
  With the RAM job store (or another database) the trail is kept in memory on each node instead (the last
  `InMemoryCapacity` events, 1000), and a warning is logged; `Storage = CronlightAuditStorage.Database` makes startup
  fail instead.
- **Table creation.** The table is created on startup if missing. Where the app has no DDL rights, set
  `CreateTable = false` and run the `Audit.` script for your database from `src/Cronlight.History/Schema`.
- **Retention.** Events older than `Retention` (90 days) are deleted every `CleanupInterval` (an hour), for every
  scheduler in the table.
- **Who can see it.** The trail names who made each change, so it has a policy of its own: `ViewPolicy`. Left
  unset, everyone who can see the dashboard sees it. To show it only to those who can change jobs, set it to the
  dashboard's `ManagePolicy`:

  ```csharp
  builder.Services.AddCronlightAudit(o => o.ViewPolicy = "JobAdmins");
  ```

  Others get no Activity tab or Recent changes, and `GET api/audit` answers them 403. A scheduler's own `ViewPolicy`
  ([several schedulers](schedulers.md)) applies to its trail too.
- **Refused attempts** (a request from another site, read-only mode, someone who may not make the change, a change
  that failed) are logged as warnings but not kept, unless `IncludeRefused = true`. They are left out by default
  because a page elsewhere could otherwise fill the table by sending refused requests in a viewer's name. With it
  on, the Activity tab can filter by outcome, and shows why each was refused.
- **What is kept** is what the log and sinks get: the time, the scheduler, the user, the action, the job, whether it
  succeeded and its status code, the reason it was refused, and the changes as JSON, with secrets already masked.
  Long values are cut to fit the table's columns (200 characters for a user or a job's name, 2000 for a reason).
- **Your own sinks** keep getting every event; this is one more sink.

The dashboard reads the trail from `GET api/audit`, described with the rest of the API in `api/openapi.json`: `group`
and `name` pick a job, `user`, `action` and `outcome` (`succeeded` or `refused`) filter, and `before` takes the last page's `nextBefore`.
