using System.Data.Common;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Logging;

namespace Cronlight.History;

/// <summary>An audit event as kept, with the id that orders it.</summary>
/// <param name="Id">Increases with each event kept, so the newest has the highest.</param>
/// <param name="Action">What was done, as <see cref="CronlightAuditEvent.Action"/> names it.</param>
/// <param name="JobGroup">The job's group; for a change to a whole group, that group, and empty for the whole scheduler.</param>
/// <param name="JobName">The job's name; empty for a change to a group, the whole scheduler or a file of jobs.</param>
/// <param name="Error">Why it was refused or failed; null when it succeeded.</param>
/// <param name="Changes">What it changed, by field, as <see cref="CronlightAuditEvent.Changes"/> has it.</param>
/// <param name="Via">How the change was asked for: null for the dashboard or its API, mcp for an MCP client's tool call.</param>
internal sealed record AuditEntryDto(
    long Id,
    DateTimeOffset TimeUtc,
    string User,
    string Action,
    string JobGroup,
    string JobName,
    bool Succeeded,
    int StatusCode,
    string? Error,
    IReadOnlyDictionary<string, CronlightAuditChange> Changes,
    string? Via);

/// <summary>One page of the audit trail, newest first.</summary>
/// <param name="NextBefore">The before= value of the next page; null on the last page.</param>
/// <param name="IncludesRefused">Whether refused attempts are kept too (<see cref="CronlightAuditOptions.IncludeRefused"/>).</param>
internal sealed record AuditPageDto(IReadOnlyList<AuditEntryDto> Entries, long? NextBefore, bool IncludesRefused);

/// <summary>Which audit events to read, newest first.</summary>
internal sealed record AuditQuery
{
    /// <summary>With <see cref="JobName"/>, one job's events and its group's and scheduler's pauses and resumes, which change
    /// it too; alone, every event in the group.</summary>
    public string? JobGroup { get; init; }

    public string? JobName { get; init; }

    public string? User { get; init; }

    public string? Action { get; init; }

    public bool? Succeeded { get; init; }

    /// <summary>Only events older than this one: the keyset of the next page.</summary>
    public long? BeforeId { get; init; }

    public int Limit { get; init; } = 50;

    /// <summary>The actions that change every job in a group, or in the scheduler, and so each job's too.</summary>
    public static readonly string[] GroupActions = ["pause-group", "resume-group"];

    public static readonly string[] SchedulerActions = ["pause-all", "resume-all"];

    public bool Matches(string schedulerName, AuditEntryDto entry, string entryScheduler) =>
        entryScheduler == schedulerName
        && (BeforeId == null || entry.Id < BeforeId)
        && (User == null || entry.User == User)
        && (Action == null || entry.Action == Action)
        && (Succeeded == null || entry.Succeeded == Succeeded)
        && MatchesJob(entry);

    private bool MatchesJob(AuditEntryDto entry)
    {
        if (JobGroup == null)
            return true;
        if (JobName == null)
            return entry.JobGroup == JobGroup;
        if (entry.JobName.Length > 0)
            return entry.JobGroup == JobGroup && entry.JobName == JobName;
        return entry.JobGroup == JobGroup && GroupActions.Contains(entry.Action)
            || entry.JobGroup.Length == 0 && SchedulerActions.Contains(entry.Action);
    }
}

/// <summary>Where the audit trail the dashboard shows is kept.</summary>
internal interface IAuditStore
{
    string Description { get; }

    /// <summary>Gets the store ready, creating its table if need be. Safe to call again, and again after it failed.</summary>
    Task Initialize(CancellationToken cancellationToken);

    Task Write(CronlightAuditEvent auditEvent, CancellationToken cancellationToken);

    Task<IReadOnlyList<AuditEntryDto>> Query(string schedulerName, AuditQuery query, CancellationToken cancellationToken);

    /// <summary>Deletes the events of every scheduler made before the cutoff, and says how many.</summary>
    Task<int> DeleteBefore(DateTimeOffset cutoffUtc, CancellationToken cancellationToken);
}

/// <summary>The longest text each column holds; longer values are cut, so a long name never loses the event.</summary>
internal static class AuditLimits
{
    public const int Scheduler = 120;
    public const int User = 200;
    public const int Action = 40;
    public const int Name = 200;
    public const int Error = 2000;
    public const int Via = 40;

    public static string Cut(string text, int length) => text.Length <= length ? text : text[..length];

    public static string? CutOrNull(string? text, int length) => text == null ? null : Cut(text, length);
}

/// <summary>Keeps the last events in memory, on this node only.</summary>
internal sealed class InMemoryAuditStore(int capacity) : IAuditStore
{
    private readonly LinkedList<(string Scheduler, AuditEntryDto Entry)> entries = new();
    private readonly Lock gate = new();
    private long lastId;

    public string Description => "memory";

    public Task Initialize(CancellationToken cancellationToken) => Task.CompletedTask;

    public Task Write(CronlightAuditEvent e, CancellationToken cancellationToken)
    {
        lock (gate)
        {
            var entry = new AuditEntryDto(++lastId, e.TimeUtc, AuditLimits.Cut(e.User, AuditLimits.User), AuditLimits.Cut(e.Action, AuditLimits.Action),
                AuditLimits.Cut(e.JobGroup, AuditLimits.Name), AuditLimits.Cut(e.JobName, AuditLimits.Name), e.Succeeded, e.StatusCode,
                AuditLimits.CutOrNull(e.Error, AuditLimits.Error), e.Changes, AuditLimits.CutOrNull(e.Via, AuditLimits.Via));
            entries.AddFirst((AuditLimits.Cut(e.Scheduler ?? "", AuditLimits.Scheduler), entry));
            while (entries.Count > Math.Max(1, capacity))
                entries.RemoveLast();
        }
        return Task.CompletedTask;
    }

    public Task<IReadOnlyList<AuditEntryDto>> Query(string schedulerName, AuditQuery query, CancellationToken cancellationToken)
    {
        lock (gate)
        {
            IReadOnlyList<AuditEntryDto> found = entries
                .Where(e => query.Matches(schedulerName, e.Entry, e.Scheduler))
                .Select(e => e.Entry)
                .Take(Math.Clamp(query.Limit, 1, 500))
                .ToList();
            return Task.FromResult(found);
        }
    }

    public Task<int> DeleteBefore(DateTimeOffset cutoffUtc, CancellationToken cancellationToken)
    {
        lock (gate)
        {
            var deleted = 0;
            while (entries.Last is { } last && last.Value.Entry.TimeUtc < cutoffUtc)
            {
                entries.RemoveLast();
                deleted++;
            }
            return Task.FromResult(deleted);
        }
    }
}

/// <summary>
/// Keeps the audit trail in the Quartz database, through the same provider and connection string as the job store, in a
/// table of its own. Times are UTC ticks in a BIGINT column, as in Quartz's own tables and history's.
/// </summary>
internal sealed class AdoAuditStore(
    QuartzDataSource dataSource,
    SqlDialect dialect,
    string tableName,
    bool createTable,
    ILogger<AdoAuditStore> logger) : IAuditStore
{
    private const string Columns =
        "SCHED_NAME, EVENT_TIME, CHANGED_BY, ACTION_NAME, JOB_GROUP, JOB_NAME, SUCCEEDED, STATUS_CODE, ERROR, CHANGES, VIA";

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private static readonly IReadOnlyDictionary<string, CronlightAuditChange> NoChanges = new Dictionary<string, CronlightAuditChange>();

    private readonly Lock gate = new();
    private Task? initialization;

    public string Description => $"{dialect.Name} table {tableName}";

    /// <summary>
    /// Creates the table once. Writes and reads wait for it, so the first change after startup is kept even if it comes
    /// before the table is made. A failure is tried again by the next call, so the table appears once the database is back.
    /// </summary>
    public Task Initialize(CancellationToken cancellationToken)
    {
        lock (gate)
        {
            if (initialization is null || initialization.IsFaulted || initialization.IsCanceled)
                // Not the caller's token: a request that goes away must not leave the table half made for the next one
                initialization = CreateTableIfMissing(CancellationToken.None);
            return initialization.WaitAsync(cancellationToken);
        }
    }

    private async Task CreateTableIfMissing(CancellationToken cancellationToken)
    {
        await using var connection = await dataSource.OpenConnection(cancellationToken);
        if (await TableExists(connection, cancellationToken))
            return;
        if (!createTable)
            throw new InvalidOperationException(
                $"Audit table {tableName} does not exist and CreateTable is off. Create it with the {dialect.Name} Audit script in the package's Schema folder.");

        logger.LogInformation("Creating Cronlight audit table {Table} ({Dialect})", tableName, dialect.Name);
        try
        {
            // One transaction where DDL is transactional (all but MySQL), so a failing statement leaves no table without
            // its indexes
            await using var transaction = await connection.BeginTransactionAsync(cancellationToken);
            foreach (var statement in dialect.SchemaStatements(tableName, "Audit"))
            {
                await using var command = connection.CreateCommand();
                command.Transaction = transaction;
                command.CommandText = statement;
                await command.ExecuteNonQueryAsync(cancellationToken);
            }
            await transaction.CommitAsync(cancellationToken);
        }
        catch (DbException)
        {
            // Another node starting at the same time may have made it
            if (!await TableExists(connection, cancellationToken))
                throw;
        }
    }

    public async Task Write(CronlightAuditEvent e, CancellationToken cancellationToken)
    {
        await Initialize(cancellationToken);
        await using var connection = await dataSource.OpenConnection(cancellationToken);
        await using var command = connection.CreateCommand();
        command.CommandText =
            $"INSERT INTO {tableName} ({Columns}) VALUES ({P("sched")}, {P("time")}, {P("user")}, {P("action")}, {P("group")}, " +
            $"{P("name")}, {P("succeeded")}, {P("status")}, {P("error")}, {P("changes")}, {P("via")})";
        Add(command, "sched", AuditLimits.Cut(e.Scheduler ?? "", AuditLimits.Scheduler));
        Add(command, "time", e.TimeUtc.UtcTicks);
        Add(command, "user", AuditLimits.Cut(e.User, AuditLimits.User));
        Add(command, "action", AuditLimits.Cut(e.Action, AuditLimits.Action));
        Add(command, "group", AuditLimits.Cut(e.JobGroup, AuditLimits.Name));
        Add(command, "name", AuditLimits.Cut(e.JobName, AuditLimits.Name));
        Add(command, "succeeded", e.Succeeded ? 1 : 0);
        Add(command, "status", e.StatusCode);
        Add(command, "error", AuditLimits.CutOrNull(e.Error, AuditLimits.Error));
        Add(command, "changes", e.Changes.Count > 0 ? JsonSerializer.Serialize(e.Changes, Json) : null);
        Add(command, "via", AuditLimits.CutOrNull(e.Via, AuditLimits.Via));
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    public async Task<IReadOnlyList<AuditEntryDto>> Query(string schedulerName, AuditQuery query, CancellationToken cancellationToken)
    {
        await Initialize(cancellationToken);
        await using var connection = await dataSource.OpenConnection(cancellationToken);
        await using var command = connection.CreateCommand();
        var where = new StringBuilder($"WHERE SCHED_NAME = {P("sched")}");
        Add(command, "sched", schedulerName);
        if (query.JobGroup != null && query.JobName != null)
        {
            // The job's own events, and the pauses and resumes of its group and of the whole scheduler, which change it too
            var groupActions = In(command, "groupAction", AuditQuery.GroupActions);
            var schedulerActions = In(command, "allAction", AuditQuery.SchedulerActions);
            where.Append($" AND (JOB_GROUP = {P("group")} AND (JOB_NAME = {P("name")} OR JOB_NAME = {P("empty")} AND ACTION_NAME IN ({groupActions}))" +
                $" OR JOB_GROUP = {P("empty")} AND JOB_NAME = {P("empty")} AND ACTION_NAME IN ({schedulerActions}))");
            Add(command, "group", query.JobGroup);
            Add(command, "name", query.JobName);
            Add(command, "empty", "");
        }
        else if (query.JobGroup != null)
        {
            where.Append($" AND JOB_GROUP = {P("group")}");
            Add(command, "group", query.JobGroup);
        }
        if (query.User != null)
        {
            where.Append($" AND CHANGED_BY = {P("user")}");
            Add(command, "user", query.User);
        }
        if (query.Action != null)
        {
            where.Append($" AND ACTION_NAME = {P("action")}");
            Add(command, "action", query.Action);
        }
        if (query.Succeeded != null)
        {
            where.Append($" AND SUCCEEDED = {P("succeeded")}");
            Add(command, "succeeded", query.Succeeded.Value ? 1 : 0);
        }
        if (query.BeforeId != null)
        {
            where.Append($" AND ID < {P("before")}");
            Add(command, "before", query.BeforeId);
        }
        command.CommandText = dialect.SelectTop(Math.Clamp(query.Limit, 1, 500), $"ID, {Columns}", $"FROM {tableName} {where} ORDER BY ID DESC");

        var entries = new List<AuditEntryDto>();
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
            entries.Add(Read(reader));
        return entries;
    }

    public async Task<int> DeleteBefore(DateTimeOffset cutoffUtc, CancellationToken cancellationToken)
    {
        await Initialize(cancellationToken);
        await using var connection = await dataSource.OpenConnection(cancellationToken);
        await using var command = connection.CreateCommand();
        command.CommandText = $"DELETE FROM {tableName} WHERE EVENT_TIME < {P("cutoff")}";
        Add(command, "cutoff", cutoffUtc.UtcTicks);
        return await command.ExecuteNonQueryAsync(cancellationToken);
    }

    private static AuditEntryDto Read(DbDataReader reader)
    {
        string? Text(int i) => reader.IsDBNull(i) ? null : reader.GetString(i);
        long Long(int i) => Convert.ToInt64(reader.GetValue(i));
        var changes = Text(10) is { } json
            ? JsonSerializer.Deserialize<Dictionary<string, CronlightAuditChange>>(json, Json) ?? NoChanges
            : NoChanges;
        return new AuditEntryDto(
            Long(0),
            new DateTimeOffset(Long(2), TimeSpan.Zero),
            reader.GetString(3),
            reader.GetString(4),
            reader.GetString(5),
            reader.GetString(6),
            Long(7) != 0,
            (int)Long(8),
            Text(9),
            changes,
            Text(11));
    }

    private async Task<bool> TableExists(DbConnection connection, CancellationToken cancellationToken)
    {
        // Portable existence check: selecting nothing from a missing table fails on every database
        try
        {
            await using var command = connection.CreateCommand();
            command.CommandText = $"SELECT COUNT(*) FROM {tableName} WHERE 1 = 0";
            await command.ExecuteScalarAsync(cancellationToken);
            return true;
        }
        catch (DbException)
        {
            return false;
        }
    }

    /// <summary>A parameter for each value, for an IN list.</summary>
    private string In(DbCommand command, string name, IEnumerable<string> values) =>
        string.Join(", ", values.Select((value, i) =>
        {
            Add(command, $"{name}{i}", value);
            return P($"{name}{i}");
        }));

    private string P(string name) => dataSource.Parameter(name);

    private void Add(DbCommand command, string name, object? value) => dataSource.AddParameter(command, name, value);
}
