using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.Http.HttpResults;
using Npgsql;
using Octobazaar.Payments;
using Octobazaar.Payments.Api;
using Octobazaar.Payments.Data;
using Octobazaar.Payments.Kafka;
using Octobazaar.Payments.Notifications;
using Prometheus;

// "dotnet Octobazaar.Payments.dll migrate" updates the tables and exits.
// Without an argument the app serves HTTP and reads Kafka.
if (args.Length > 0 && args[0] == "migrate")
{
    return await RunMigrations();
}

Settings settings;
try
{
    settings = Settings.FromEnvironment();
}
catch (Exception error) when (error is InvalidOperationException or FormatException)
{
    Console.Error.WriteLine($"payments could not start: {error.Message}");
    return 1;
}

var builder = WebApplication.CreateBuilder(args);

AddJsonLogging(builder.Logging, settings.MinimumLogLevel);
builder.WebHost.UseUrls($"http://0.0.0.0:{settings.Port}");

// Give requests in flight and the Kafka consumer time to finish after SIGTERM.
builder.Services.Configure<HostOptions>(options => options.ShutdownTimeout = TimeSpan.FromSeconds(20));

builder.Services.AddSingleton(settings);
builder.Services.AddSingleton(NpgsqlDataSource.Create(settings.DbConnection));
builder.Services.AddSingleton<CardTokenStore>();
builder.Services.AddSingleton<PaymentEventsProducer>();
builder.Services.AddSingleton<PaymentProcessor>();
builder.Services.AddHostedService<OrderEventsConsumer>();
builder.Services.AddHttpClient<NotificationsClient>(http => http.Timeout = TimeSpan.FromSeconds(10));

builder.Services
    .AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(options => LoginCheck.Configure(options, settings.JwtSecret));
builder.Services.AddAuthorization();

var app = builder.Build();

app.UseExceptionHandler(errorApp => errorApp.Run(async context =>
{
    // Kestrel throws this when it cannot read a body, such as one cut off half way.
    var error = context.Features.Get<IExceptionHandlerFeature>()?.Error;
    if (error is BadHttpRequestException badRequest)
    {
        context.Response.StatusCode = badRequest.StatusCode;
        await context.Response.WriteAsJsonAsync(new { error = "Body is not valid JSON" });
        return;
    }
    context.Response.StatusCode = StatusCodes.Status500InternalServerError;
    await context.Response.WriteAsJsonAsync(new { error = "Something went wrong" });
}));

app.UseHttpMetrics();
app.UseAuthentication();
app.UseAuthorization();

// Liveness: the process is up. Kubernetes restarts the pod when this fails.
app.MapGet("/health/live", () => Results.Ok(new { status = "ok" }));

// Readiness: the database answers and the tables exist. Kubernetes stops sending traffic when this fails.
app.MapGet("/health/ready", async Task<Results<Ok<object>, JsonHttpResult<object>>> (NpgsqlDataSource dataSource, CancellationToken cancellationToken) =>
{
    try
    {
        await using var command = dataSource.CreateCommand("SELECT to_regclass('public.card_tokens') IS NOT NULL");
        var tablesExist = (bool)(await command.ExecuteScalarAsync(cancellationToken))!;
        if (!tablesExist)
        {
            return TypedResults.Json<object>(new { status = "not ready", database = "tables missing, run the migrate command" }, statusCode: 503);
        }
        return TypedResults.Ok<object>(new { status = "ok", database = "ok" });
    }
    catch (Exception error) when (error is NpgsqlException or TimeoutException or InvalidOperationException)
    {
        return TypedResults.Json<object>(new { status = "not ready", database = error.Message }, statusCode: 503);
    }
});

app.MapMetrics("/metrics");
app.MapTokenEndpoints();
app.MapFallback(() => TokenEndpoints.Error(StatusCodes.Status404NotFound, "Not found"));

app.Logger.LogInformation("Payments listening on port {Port}", settings.Port);
await app.RunAsync();
return 0;

static void AddJsonLogging(ILoggingBuilder logging, LogLevel minimumLevel)
{
    // One JSON object per line on stdout, the same as the other services.
    logging.ClearProviders();
    logging.AddJsonConsole(options =>
    {
        options.UseUtcTimestamp = true;
        options.TimestampFormat = "yyyy-MM-ddTHH:mm:ss.fffZ";
    });
    logging.SetMinimumLevel(minimumLevel);
    logging.AddFilter("Microsoft.AspNetCore", LogLevel.Warning);
    logging.AddFilter("System.Net.Http.HttpClient", LogLevel.Warning);
}

static async Task<int> RunMigrations()
{
    using var loggerFactory = LoggerFactory.Create(logging => AddJsonLogging(logging, LogLevel.Information));
    var logger = loggerFactory.CreateLogger("Migrate");
    try
    {
        await using var dataSource = NpgsqlDataSource.Create(Settings.Required("DB_CONNECTION"));
        await new Migrator(dataSource, loggerFactory.CreateLogger<Migrator>()).RunAsync();
        return 0;
    }
    catch (Exception error)
    {
        logger.LogError(error, "Migration failed");
        return 1;
    }
}
