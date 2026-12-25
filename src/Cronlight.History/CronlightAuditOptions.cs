namespace Cronlight;

public enum CronlightAuditStorage
{
    /// <summary>The Quartz database when the host uses a supported ADO store, otherwise in memory.</summary>
    Auto,

    /// <summary>The Quartz database; startup fails if the host's store cannot be used.</summary>
    Database,

    /// <summary>A bounded in-memory list per node. Lost on restart and not shared across a cluster.</summary>
    InMemory
}

/// <summary>
/// How the dashboard keeps the audit trail it shows on its Activity tab and on each job's panel
/// (<see cref="CronlightAuditExtensions.AddCronlightAudit"/>).
/// </summary>
public class CronlightAuditOptions
{
    public CronlightAuditStorage Storage { get; set; } = CronlightAuditStorage.Auto;

    /// <summary>Audit table. Defaults to the Quartz table prefix + CRONLIGHT_AUDIT.</summary>
    public string? TableName { get; set; }

    /// <summary>
    /// Create the table on startup when it does not exist. Turn off where the app has no DDL rights
    /// and create it from the Audit scripts in the package's Schema folder instead.
    /// </summary>
    public bool CreateTable { get; set; } = true;

    /// <summary>Events older than this are deleted. Null keeps everything.</summary>
    public TimeSpan? Retention { get; set; } = TimeSpan.FromDays(90);

    public TimeSpan CleanupInterval { get; set; } = TimeSpan.FromHours(1);

    /// <summary>
    /// Keep refused attempts too, such as a change from another site, in read-only mode or by someone who may not make it,
    /// and changes that failed. Off by default: the log has them as warnings, and a page elsewhere could otherwise fill
    /// the table by sending refused requests in a viewer's name.
    /// </summary>
    public bool IncludeRefused { get; set; }

    /// <summary>
    /// Authorization policy required to see the audit trail, which names who made each change. Null lets everyone who
    /// can see the dashboard (<see cref="CronlightOptions.ViewPolicy"/>) see it too. Set it to the dashboard's
    /// <see cref="CronlightOptions.ManagePolicy"/>, say, to show it only to those who can change jobs.
    /// </summary>
    public string? ViewPolicy { get; set; }

    /// <summary>Events kept per node by the in-memory store.</summary>
    public int InMemoryCapacity { get; set; } = 1000;
}
