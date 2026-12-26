using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;

namespace Cronlight.Tests;

/// <summary>The audit trail kept for the dashboard (AddCronlightAudit): in the database or in memory, and its API.</summary>
internal static class AuditTrailScenarios
{
    private static readonly string Plain = typeof(PlainJob).FullName!;

    public static Action<IServiceCollection> Audit(Action<CronlightAuditOptions>? configure = null) =>
        services => services.AddCronlightAudit(configure);

    public static async Task<JsonElement> Read(HttpClient client, string query = "")
    {
        var response = await client.GetAsync($"api/audit{query}");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    public static async Task<List<JsonElement>> Entries(HttpClient client, string query = "") =>
        (await Read(client, query)).GetProperty("entries").EnumerateArray().ToList();

    public static IEnumerable<string?> Actions(IEnumerable<JsonElement> entries) =>
        entries.Select(e => e.GetProperty("action").GetString());

    public static async Task Create(HttpClient client, string name, string group = "billing", object? data = null)
    {
        var response = await client.PostJson("api/jobs", new
        {
            type = Plain,
            name,
            group,
            description = "Weekly",
            data,
            triggers = new[] { new { cronExpression = "0 0 6 ? * MON" } },
        });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
    }

    /// <summary>Changes are kept with who made them, what changed and the outcome, and read back newest first.</summary>
    public static async Task KeepsChangesNewestFirst(TestHost host)
    {
        var client = host.Client();
        await Create(client, "invoices", data: new { region = "eu", apiToken = "s3cr3t" });
        Assert.Equal(HttpStatusCode.NoContent,
            (await client.PutJson("api/jobs/billing/invoices", new { description = "Daily", data = new { region = "us", apiToken = "s3cr3t-2" } })).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await client.PostAsync("api/jobs/billing/invoices/pause", null)).StatusCode);

        var page = await Read(client);
        Assert.Equal(JsonValueKind.Null, page.GetProperty("nextBefore").ValueKind);
        Assert.False(page.GetProperty("includesRefused").GetBoolean());
        var entries = page.GetProperty("entries").EnumerateArray().ToList();
        Assert.Equal(["pause", "update", "create"], Actions(entries));
        Assert.True(entries[0].GetProperty("id").GetInt64() > entries[1].GetProperty("id").GetInt64());
        Assert.All(entries, e =>
        {
            Assert.Equal("anonymous", e.GetProperty("user").GetString());
            Assert.Equal(("billing", "invoices"), (e.GetProperty("jobGroup").GetString(), e.GetProperty("jobName").GetString()));
            Assert.True(e.GetProperty("succeeded").GetBoolean());
            Assert.Equal(JsonValueKind.Null, e.GetProperty("error").ValueKind);
            Assert.Equal(JsonValueKind.Null, e.GetProperty("via").ValueKind);
            Assert.InRange(e.GetProperty("timeUtc").GetDateTimeOffset(), DateTimeOffset.UtcNow.AddMinutes(-1), DateTimeOffset.UtcNow.AddSeconds(1));
        });
        Assert.Equal(201, entries[2].GetProperty("statusCode").GetInt32());

        var changes = entries[1].GetProperty("changes");
        Assert.Equal("Weekly", changes.GetProperty("description").GetProperty("before").GetString());
        Assert.Equal("Daily", changes.GetProperty("description").GetProperty("after").GetString());
        Assert.Equal("eu", changes.GetProperty("data.region").GetProperty("before").GetString());
        Assert.Equal("us", changes.GetProperty("data.region").GetProperty("after").GetString());
        // A secret that changed is kept as changed, never with its value
        Assert.Equal("********", changes.GetProperty("data.apiToken").GetProperty("after").GetString());
        Assert.DoesNotContain("s3cr3t", entries.Select(e => e.GetRawText()).Aggregate((a, b) => a + b));
        Assert.Empty(entries[0].GetProperty("changes").EnumerateObject());
    }

    /// <summary>
    /// A job's changes include its group's and the whole scheduler's pauses and resumes, which change it too; the other
    /// filters pick a user's, an action's, and a group's.
    /// </summary>
    public static async Task FiltersByJobUserAndAction(TestHost host)
    {
        var client = host.Client();
        await Create(client, "invoices");
        await Create(client, "reminders");
        await Create(client, "cleanup", group: "ops");
        await client.PostAsync("api/groups/billing/pause", null);
        await client.PostAsync("api/groups/ops/pause", null);
        await client.PostAsync("api/scheduler/resume", null);
        await client.PostAsync("api/jobs/billing/reminders/trigger", null);

        Assert.Equal(["resume-all", "pause-group", "create"], Actions(await Entries(client, "?group=billing&name=invoices")));
        Assert.Equal(["trigger", "resume-all", "pause-group", "create"], Actions(await Entries(client, "?group=billing&name=reminders")));
        Assert.Equal(["trigger", "pause-group", "create", "create"], Actions(await Entries(client, "?group=billing")));
        Assert.Equal(["pause-group", "pause-group"], Actions(await Entries(client, "?action=pause-group")));
        Assert.Equal(7, (await Entries(client, "?user=anonymous")).Count);
        Assert.Empty(await Entries(client, "?user=someone-else"));
        Assert.Equal(7, (await Entries(client, "?outcome=succeeded")).Count);

        // Pages of two, each starting after the last one's oldest
        var first = await Read(client, "?limit=2");
        Assert.Equal(["trigger", "resume-all"], Actions(first.GetProperty("entries").EnumerateArray()));
        var second = await Read(client, $"?limit=2&before={first.GetProperty("nextBefore").GetInt64()}");
        Assert.Equal(["pause-group", "pause-group"], Actions(second.GetProperty("entries").EnumerateArray()));
        var last = await Read(client, "?limit=7");
        Assert.Equal(JsonValueKind.Null, last.GetProperty("nextBefore").ValueKind);
    }

    /// <summary>Old events are deleted after the retention period.</summary>
    public static async Task DeletesOldEvents(TestHost host)
    {
        var client = host.Client();
        await Create(client, "invoices");
        for (var deadline = DateTime.UtcNow.AddSeconds(15); (await Entries(client)).Count > 0; await Task.Delay(100))
            Assert.True(DateTime.UtcNow < deadline, "The audit event was not deleted after its retention period");
    }
}

public class AuditTrailTests
{
    private static Action<CronlightAuditOptions> Storage(bool database) =>
        o => o.Storage = database ? CronlightAuditStorage.Database : CronlightAuditStorage.InMemory;

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Changes_are_kept_with_who_made_them_and_read_back_newest_first(bool database)
    {
        await using var host = await TestHost.Start(services: AuditTrailScenarios.Audit(Storage(database)));
        await AuditTrailScenarios.KeepsChangesNewestFirst(host);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task A_jobs_changes_include_its_groups_and_schedulers_pauses_and_the_trail_filters_by_user_and_action(bool database)
    {
        await using var host = await TestHost.Start(services: AuditTrailScenarios.Audit(Storage(database)));
        await AuditTrailScenarios.FiltersByJobUserAndAction(host);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Events_older_than_the_retention_period_are_deleted(bool database)
    {
        await using var host = await TestHost.Start(services: AuditTrailScenarios.Audit(o =>
        {
            Storage(database)(o);
            o.Retention = TimeSpan.FromMilliseconds(300);
            o.CleanupInterval = TimeSpan.FromMilliseconds(200);
        }));
        await AuditTrailScenarios.DeletesOldEvents(host);
    }

    [Fact]
    public async Task The_trail_is_in_the_quartz_database_by_default()
    {
        await using var host = await TestHost.Start(services: AuditTrailScenarios.Audit());
        await AuditTrailScenarios.Create(host.Client(), "invoices");
        Assert.Equal(1L, Convert.ToInt64(await host.Database.Scalar("SELECT COUNT(*) FROM QRTZ_CRONLIGHT_AUDIT WHERE JOB_NAME = 'invoices'")));
    }

    [Fact]
    public async Task Without_a_database_the_trail_is_kept_in_memory()
    {
        await using var host = await TestHost.Start(ramJobStore: true, services: AuditTrailScenarios.Audit());
        await AuditTrailScenarios.Create(host.Client(), "invoices");
        Assert.Single(await AuditTrailScenarios.Entries(host.Client()));
    }

    [Fact]
    public async Task Without_a_database_asking_for_it_fails_at_startup()
    {
        var failure = await Assert.ThrowsAnyAsync<Exception>(() =>
            TestHost.Start(ramJobStore: true, services: AuditTrailScenarios.Audit(o => o.Storage = CronlightAuditStorage.Database)));
        Assert.Contains("audit trail cannot use the database", failure.ToString());
    }

    [Fact]
    public async Task Refused_attempts_are_kept_only_when_asked_for()
    {
        await using (var host = await TestHost.Start(configure: o => o.ReadOnly = true, services: AuditTrailScenarios.Audit()))
        {
            var refused = await host.Client().PostAsync("api/jobs/billing/invoices/pause", null);
            Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
            Assert.Empty(await AuditTrailScenarios.Entries(host.Client()));
        }

        await using (var host = await TestHost.Start(configure: o => o.ReadOnly = true,
            services: AuditTrailScenarios.Audit(o => o.IncludeRefused = true)))
        {
            var client = host.Client();
            await client.PostAsync("api/jobs/billing/invoices/pause", null);
            var page = await AuditTrailScenarios.Read(client);
            Assert.True(page.GetProperty("includesRefused").GetBoolean());
            var entry = Assert.Single(page.GetProperty("entries").EnumerateArray());
            Assert.False(entry.GetProperty("succeeded").GetBoolean());
            Assert.Equal(403, entry.GetProperty("statusCode").GetInt32());
            Assert.Equal("Cronlight is in read-only mode.", entry.GetProperty("error").GetString());
            Assert.Single(await AuditTrailScenarios.Entries(client, "?outcome=refused"));
            Assert.Empty(await AuditTrailScenarios.Entries(client, "?outcome=succeeded"));
        }
    }

    [Fact]
    public async Task The_dashboard_shows_the_trail_to_those_who_may_see_it()
    {
        await using var host = await TestHost.Start("Production", o =>
        {
            o.ViewPolicy = "Viewers";
            o.ManagePolicy = "Admins";
        }, services: AuditTrailScenarios.Audit(o => o.ViewPolicy = "Admins"));
        var (viewer, admin) = (host.Client("viewer"), host.Client("admin"));

        async Task<List<string?>> Features(HttpClient client) =>
            (await client.GetFromJsonAsync<JsonElement>("api/scheduler")).GetProperty("features").EnumerateArray()
                .Select(f => f.GetString()).ToList();

        Assert.Contains("audit", await Features(admin));
        Assert.DoesNotContain("audit", await Features(viewer));
        Assert.Equal(HttpStatusCode.Forbidden, (await viewer.GetAsync("api/audit")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await host.Client().GetAsync("api/audit")).StatusCode);

        await AuditTrailScenarios.Create(admin, "invoices");
        var entry = Assert.Single(await AuditTrailScenarios.Entries(admin));
        Assert.Equal("test", entry.GetProperty("user").GetString());
    }

    [Fact]
    public async Task Without_its_own_policy_the_trail_is_for_everyone_who_may_see_the_dashboard()
    {
        await using var host = await TestHost.Start("Production", o =>
        {
            o.ViewPolicy = "Viewers";
            o.ManagePolicy = "Admins";
        }, services: AuditTrailScenarios.Audit());
        Assert.Empty(await AuditTrailScenarios.Entries(host.Client("viewer")));
        Assert.Equal(HttpStatusCode.Unauthorized, (await host.Client().GetAsync("api/audit")).StatusCode);
    }

    [Fact]
    public async Task Without_the_audit_trail_the_dashboard_has_no_activity()
    {
        await using var host = await TestHost.Start();
        var features = (await host.Client().GetFromJsonAsync<JsonElement>("api/scheduler")).GetProperty("features");
        Assert.DoesNotContain("audit", features.EnumerateArray().Select(f => f.GetString()));
        Assert.Equal(HttpStatusCode.NotFound, (await host.Client().GetAsync("api/audit")).StatusCode);
    }

    [Theory]
    [InlineData("?name=invoices")]
    [InlineData("?outcome=maybe")]
    public async Task Queries_that_make_no_sense_are_refused(string query)
    {
        await using var host = await TestHost.Start(services: AuditTrailScenarios.Audit());
        Assert.Equal(HttpStatusCode.BadRequest, (await host.Client().GetAsync($"api/audit{query}")).StatusCode);
    }

    [Fact]
    public async Task Each_event_is_kept_once_however_often_the_trail_is_added()
    {
        await using var host = await TestHost.Start(services: s =>
        {
            s.AddCronlightAudit();
            s.AddCronlightAudit(o => o.Storage = CronlightAuditStorage.InMemory);
        });
        await AuditTrailScenarios.Create(host.Client(), "invoices");
        Assert.Single(await AuditTrailScenarios.Entries(host.Client()));
    }
}
