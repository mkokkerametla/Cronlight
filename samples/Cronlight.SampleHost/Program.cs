using System.Security.Claims;
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Authentication;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Options;
using Quartz;
using Cronlight;
using Cronlight.Mcp;
using Microsoft.Extensions.AI;
using Cronlight.SampleHost;

var builder = WebApplication.CreateBuilder(args);

var connectionString = builder.Configuration.GetConnectionString("Quartz") ?? "Data Source=quartz.db";
EnsureSchema(connectionString);

// The host's normal Quartz setup; the dashboard does not touch any of this
builder.Services.AddQuartz(q =>
{
    q.SchedulerName = "SampleHost";
    q.UsePersistentStore(store =>
    {
        store.UseProperties = true;
        store.UseMicrosoftSQLite(connectionString);
        store.UseNewtonsoftJsonSerializer();
        store.PerformSchemaValidation = true;
    });
});
// Quartz properties from configuration too, e.g. Quartz:quartz.jobStore.misfireThreshold (in milliseconds)
builder.Services.Configure<QuartzOptions>(builder.Configuration.GetSection("Quartz"));
builder.Services.AddQuartzHostedService(o => o.WaitForJobsToComplete = true);
// A second, in-memory scheduler built in code, to show the dashboard's scheduler picker
builder.Services.AddHostedService<ReportsScheduler>();

// Execution history, stored next to the Quartz tables (QRTZ_CRONLIGHT_HISTORY)
builder.Services.AddCronlightHistory(o => o.Retention = TimeSpan.FromDays(7));

// The audit trail on the Activity tab and each job's panel, stored next to the Quartz tables (QRTZ_CRONLIGHT_AUDIT)
builder.Services.AddCronlightAudit();

// HTTP request job: lets people schedule API calls from the UI, to the hosts listed here only
builder.Services.AddHttpJob(o =>
{
    // The demo calls its own /demo endpoints on this machine. Real apps list their APIs' hosts
    // instead and leave AllowPrivateNetworks off.
    o.AllowedHosts.AddRange(["127.0.0.1", "localhost"]);
    o.AllowPrivateNetworks = true;
    builder.Configuration.GetSection("HttpJob").Bind(o);
});

// Demo auth: the "X-Demo-Role" header becomes a role claim, so anyone can claim any role. Do not copy it: real hosts
// use their own scheme (cookies, OpenID Connect, Windows authentication).
builder.Services.AddAuthentication("Demo").AddScheme<AuthenticationSchemeOptions, DemoAuthHandler>("Demo", null);
builder.Services.AddAuthorization(o =>
{
    o.AddPolicy("QuartzViewers", p => p.RequireRole("viewer", "admin"));
    o.AddPolicy("QuartzAdmins", p => p.RequireRole("admin"));
});

// Alerts when a job fails twice in a row, and when it recovers. Without webhooks or email they are only
// logged; add them under "CronlightAlerts:Webhooks" and "CronlightAlerts:Email" in configuration.
builder.Services.AddCronlightAlerts(o =>
{
    o.AfterConsecutiveFailures = 2;
    builder.Configuration.GetSection("CronlightAlerts").Bind(o);
});

// Demo secret; real apps keep these in user secrets, environment variables or a key vault
builder.Configuration["JobSecrets:Demo:OrdersToken"] ??= "Bearer demo-token";

builder.Services.AddCronlight(o =>
{
    // Secret parameters may name a secret from configuration instead of holding it, e.g.
    // authorization = secret:Demo:OrdersToken for the HTTP job calling /demo/orders
    o.SecretsSection = "JobSecrets";
    // Bound from config so the spike can flip modes without recompiling
    builder.Configuration.GetSection("Cronlight").Bind(o);
});

// An MCP server at /ops/jobs/mcp, so AI assistants can read the jobs, runs and logs, and here also pause, resume and run
// them. Clients send X-Demo-Role as the dashboard does, e.g.
// claude mcp add --transport http cronlight http://localhost:5099/ops/jobs/mcp --header "X-Demo-Role: admin"
builder.Services.AddCronlightMcp(o => o.AllowActions = true);

// AI mode in the dashboard, when a model is configured: any OpenAI-compatible endpoint, with the key in user secrets
// (Assistant:ApiKey; read in Development only). For example Cloudflare Workers AI with
//   Assistant__Endpoint=https://api.cloudflare.com/client/v4/accounts/<account-id>/ai/v1 Assistant__Model=@cf/openai/gpt-oss-120b
// OpenAI with Assistant__Model=gpt-5-mini (no endpoint), or a local Ollama, which needs no key, with
//   Assistant__Endpoint=http://localhost:11434/v1 Assistant__Model=qwen2.5:7b
// See docs/ai-mode.md. Any IChatClient works.
if (builder.Configuration["Assistant:Model"] is { Length: > 0 } model)
{
    var endpoint = builder.Configuration["Assistant:Endpoint"];
    var client = new OpenAI.OpenAIClient(
        // A local model needs no key, and the client needs one anyway
        new System.ClientModel.ApiKeyCredential(builder.Configuration["Assistant:ApiKey"] is { Length: > 0 } key ? key : "none"),
        new OpenAI.OpenAIClientOptions { Endpoint = endpoint is { Length: > 0 } ? new Uri(endpoint) : null });
    builder.Services.AddChatClient(client.GetChatClient(model).AsIChatClient());
    builder.Services.AddCronlightAssistant();
}

// Health of every scheduler served, for load balancers and Kubernetes probes: GET /healthz
builder.Services.AddHealthChecks().AddCronlight();

var app = builder.Build();
app.UseAuthentication();
app.UseAuthorization();

app.MapGet("/", () => Results.Redirect("/ops/jobs/"));

// Local endpoints for the HTTP job to call in the demo, so it works without an external API
app.MapGet("/demo/status/{code:int}", (int code) => Results.StatusCode(code));
app.MapPost("/demo/orders", async (HttpRequest request) =>
{
    using var reader = new StreamReader(request.Body);
    var body = await reader.ReadToEndAsync();
    return request.Headers.Authorization.ToString() == "Bearer demo-token"
        ? Results.Accepted(value: new { received = body.Length })
        : Results.Unauthorized();
});
app.MapGet("/demo/slow", async () =>
{
    await Task.Delay(TimeSpan.FromSeconds(10));
    return Results.Ok();
});
app.MapCronlight("/ops/jobs");
app.MapCronlightMcp("/ops/jobs/mcp");
app.MapHealthChecks("/healthz");

app.Run();

static void EnsureSchema(string connectionString)
{
    using var connection = new SqliteConnection(connectionString);
    connection.Open();
    using var check = connection.CreateCommand();
    check.CommandText = "SELECT count(*) FROM sqlite_master WHERE name = 'QRTZ_JOB_DETAILS'";
    if ((long)check.ExecuteScalar()! > 0)
        return;

    using var create = connection.CreateCommand();
    create.CommandText = File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "tables_sqlite.sql"));
    create.ExecuteNonQuery();
}

class DemoAuthHandler(IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder)
    : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
{
    protected override Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        var role = Request.Headers["X-Demo-Role"].ToString();
        if (string.IsNullOrEmpty(role))
            return Task.FromResult(AuthenticateResult.NoResult());

        var identity = new ClaimsIdentity(new[] { new Claim(ClaimTypes.Name, "demo"), new Claim(ClaimTypes.Role, role) }, Scheme.Name);
        return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), Scheme.Name)));
    }
}
