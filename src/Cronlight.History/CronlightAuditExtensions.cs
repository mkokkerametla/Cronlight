using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Cronlight.History;

namespace Cronlight;

public static class CronlightAuditExtensions
{
    /// <summary>
    /// Keeps every change made through the dashboard, its API and MCP clients, with who made it and what changed, so the
    /// dashboard can show them: on its Activity tab, and under each job's recent runs. Uses the Quartz database when
    /// possible; see <see cref="CronlightAuditOptions"/>. The log and any <see cref="ICronlightAuditSink"/> get every
    /// event as before: this is one more sink.
    /// </summary>
    public static IServiceCollection AddCronlightAudit(
        this IServiceCollection services,
        Action<CronlightAuditOptions>? configure = null)
    {
        services.AddOptions<CronlightAuditOptions>();
        if (configure != null)
            services.Configure(configure);

        services.TryAddSingleton<QuartzDataSource>();
        services.TryAddSingleton<IAuditStore>(CreateStore);
        // Once, however often it is called: a second registration would keep each event twice and map the route twice
        services.TryAddEnumerable(ServiceDescriptor.Singleton<ICronlightAuditSink, AuditStoreSink>());
        services.TryAddEnumerable(ServiceDescriptor.Singleton<DashboardExtension, AuditExtension>());
        services.TryAddEnumerable(ServiceDescriptor.Singleton<IHostedService, AuditMaintenance>());
        return services;
    }

    private static IAuditStore CreateStore(IServiceProvider services)
    {
        var options = services.GetRequiredService<IOptions<CronlightAuditOptions>>().Value;
        var logger = services.GetRequiredService<ILoggerFactory>().CreateLogger("Cronlight.Audit.Store");

        if (options.Storage == CronlightAuditStorage.InMemory)
            return new InMemoryAuditStore(options.InMemoryCapacity);

        var dataSource = services.GetRequiredService<QuartzDataSource>();
        var dialect = SqlDialect.ForProvider(dataSource.ProviderName);
        var tableName = options.TableName ?? $"{dataSource.TablePrefix}CRONLIGHT_AUDIT";

        if (dataSource.Provider != null && dialect != null && QuartzDataSource.IsSafeIdentifier(tableName))
        {
            logger.LogInformation("Cronlight's audit trail is stored in {Dialect} table {Table}", dialect.Name, tableName);
            return new AdoAuditStore(dataSource, dialect, tableName, options.CreateTable, services.GetRequiredService<ILogger<AdoAuditStore>>());
        }

        var reason = dataSource.Provider == null
            ? "the Quartz job store is not a database the dashboard can open"
            : dialect == null
                ? $"provider '{dataSource.ProviderName}' is not supported (SQL Server, PostgreSQL, MySQL and SQLite are)"
                : $"table name '{tableName}' is not a plain identifier";

        if (options.Storage == CronlightAuditStorage.Database)
            throw new InvalidOperationException($"Cronlight's audit trail cannot use the database: {reason}.");

        logger.LogWarning("Cronlight's audit trail is kept in memory on each node because {Reason}", reason);
        return new InMemoryAuditStore(options.InMemoryCapacity);
    }
}

/// <summary>Keeps each audit event in the store, refused attempts only when asked to.</summary>
internal sealed class AuditStoreSink(IAuditStore store, IOptions<CronlightAuditOptions> options) : ICronlightAuditSink
{
    public Task WriteAsync(CronlightAuditEvent auditEvent, CancellationToken cancellationToken) =>
        auditEvent.Succeeded || options.Value.IncludeRefused ? store.Write(auditEvent, cancellationToken) : Task.CompletedTask;
}

/// <summary>Creates the audit table at startup, and deletes events older than the retention period.</summary>
internal sealed class AuditMaintenance(IAuditStore store, IOptions<CronlightAuditOptions> options, ILogger<AuditMaintenance> logger)
    : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var interval = options.Value.CleanupInterval > TimeSpan.Zero ? options.Value.CleanupInterval : TimeSpan.FromHours(1);
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await store.Initialize(stoppingToken);
                if (options.Value.Retention is { } retention)
                {
                    var deleted = await store.DeleteBefore(DateTimeOffset.UtcNow - retention, stoppingToken);
                    if (deleted > 0)
                        logger.LogInformation("Deleted {Count} audit events older than {Retention}", deleted, retention);
                }
            }
            catch (Exception ex) when (!stoppingToken.IsCancellationRequested)
            {
                // Each change still goes to the log; the dashboard shows the error when it reads the trail
                logger.LogError(ex, "Cronlight's audit trail in {Store} could not be prepared or cleaned up; trying again in {Interval}",
                    store.Description, interval);
            }

            try
            {
                await Task.Delay(interval, stoppingToken);
            }
            catch (OperationCanceledException)
            {
                return;
            }
        }
    }
}

/// <summary>The audit trail's endpoint in the dashboard's API, and its Activity tab.</summary>
internal sealed class AuditExtension(IOptions<CronlightAuditOptions> auditOptions) : DashboardExtension
{
    public const string Name = "audit";
    private const int DefaultPageSize = 50;
    private const int MaxPageSize = 200;

    public override string Feature => Name;

    public override Task<bool> IsAvailable(HttpContext http, CronlightOptions options) =>
        DashboardApi.Authorized(http, auditOptions.Value.ViewPolicy);

    public override void Map(RouteGroupBuilder api, CronlightOptions options)
    {
        api.MapGet("/audit", Read)
            .WithTags("Audit")
            .WithSummary("Changes made through the dashboard, its API and MCP clients, newest first, with who made each")
            .WithDescription("group and name pick one job's changes, with its group's and the whole scheduler's pauses and resumes; group " +
                "alone, every change in the group. user picks one user's, action one action's (create, update, pause, resume, trigger, " +
                "cancel, cancel-retry, delete, pause-group, resume-group, pause-all, resume-all, import, import-dry-run), and outcome " +
                "succeeded or refused. Pages hold 50 changes unless limit says otherwise, at most 200; before= takes the last page's " +
                "nextBefore. 403 without the audit trail's policy.")
            .Produces<AuditPageDto>().ProducesProblem(StatusCodes.Status400BadRequest).ProducesProblem(StatusCodes.Status403Forbidden);
    }

    internal async Task<IResult> Read(HttpContext http, IAuditStore store, string? group, string? name, string? user, string? action,
        string? outcome, long? before, int? limit, CancellationToken cancellationToken)
    {
        if (!await DashboardApi.Authorized(http, auditOptions.Value.ViewPolicy))
            return Results.Problem(title: "Access denied.", detail: "You do not have access to the audit trail.",
                statusCode: StatusCodes.Status403Forbidden);
        if (name != null && group == null)
            return DashboardApi.Invalid("name needs group too: job names are only unique within a group.");
        bool? succeeded = outcome?.ToLowerInvariant() switch
        {
            null => null,
            "succeeded" => true,
            "refused" => false,
            _ => null,
        };
        if (outcome != null && succeeded == null)
            return DashboardApi.Invalid($"Unknown outcome '{outcome}': succeeded or refused.");

        var scheduler = await DashboardApi.Scheduler(http, cancellationToken);
        var pageSize = Math.Clamp(limit ?? DefaultPageSize, 1, MaxPageSize);
        var entries = await store.Query(scheduler.SchedulerName, new AuditQuery
        {
            JobGroup = group,
            JobName = name,
            User = user,
            Action = action,
            Succeeded = succeeded,
            BeforeId = before,
            // One more than the page, which says whether another page follows
            Limit = pageSize + 1,
        }, cancellationToken);

        var page = entries.Take(pageSize).ToList();
        return Results.Ok(new AuditPageDto(page, entries.Count > pageSize ? page[^1].Id : null, auditOptions.Value.IncludeRefused));
    }
}
