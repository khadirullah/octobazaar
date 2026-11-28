namespace Octobazaar.Payments;

// Every setting comes from an environment variable, so the same build runs
// on a laptop, in a container and in Kubernetes without changes.
public sealed class Settings
{
    public required int Port { get; init; }
    public required string DbConnection { get; init; }
    public required string[] KafkaBrokers { get; init; }
    public required string JwtSecret { get; init; }
    public required string InternalToken { get; init; }
    public required string NotificationsUrl { get; init; }
    public required string LogLevel { get; init; }

    public static Settings FromEnvironment()
    {
        var jwtSecret = Required("JWT_SECRET");
        if (jwtSecret.Length < 32)
        {
            throw new InvalidOperationException("JWT_SECRET must be at least 32 characters");
        }

        return new Settings
        {
            Port = int.Parse(Optional("PORT", "8004")),
            DbConnection = Required("DB_CONNECTION"),
            KafkaBrokers = Required("KAFKA_BROKERS").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries),
            JwtSecret = jwtSecret,
            InternalToken = Required("INTERNAL_TOKEN"),
            NotificationsUrl = Required("NOTIFICATIONS_URL").TrimEnd('/'),
            LogLevel = Optional("LOG_LEVEL", "info"),
        };
    }

    public static string Required(string name)
    {
        var value = Environment.GetEnvironmentVariable(name);
        if (string.IsNullOrWhiteSpace(value))
        {
            throw new InvalidOperationException($"Missing environment variable {name}");
        }
        return value;
    }

    private static string Optional(string name, string fallback)
    {
        var value = Environment.GetEnvironmentVariable(name);
        return string.IsNullOrWhiteSpace(value) ? fallback : value;
    }

    // LOG_LEVEL uses the same words as the other services: debug, info, warn, error.
    public Microsoft.Extensions.Logging.LogLevel MinimumLogLevel => LogLevel.ToLowerInvariant() switch
    {
        "trace" => Microsoft.Extensions.Logging.LogLevel.Trace,
        "debug" => Microsoft.Extensions.Logging.LogLevel.Debug,
        "warn" or "warning" => Microsoft.Extensions.Logging.LogLevel.Warning,
        "error" => Microsoft.Extensions.Logging.LogLevel.Error,
        _ => Microsoft.Extensions.Logging.LogLevel.Information,
    };
}
