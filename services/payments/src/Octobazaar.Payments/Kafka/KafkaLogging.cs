using Confluent.Kafka;

namespace Octobazaar.Payments.Kafka;

// The Kafka client library writes its own plain-text lines to stderr by default.
// These handlers send them through the app's logger instead, so every line stays JSON.
public static class KafkaLogging
{
    public static void Log(ILogger logger, LogMessage message)
    {
        var level = message.Level switch
        {
            SyslogLevel.Emergency or SyslogLevel.Alert or SyslogLevel.Critical or SyslogLevel.Error => LogLevel.Error,
            SyslogLevel.Warning => LogLevel.Warning,
            SyslogLevel.Notice or SyslogLevel.Info => LogLevel.Information,
            _ => LogLevel.Debug,
        };
        logger.Log(level, "Kafka {Client}: {Message}", message.Name, message.Message);
    }

    // Most errors are already in the log lines above and Kafka recovers from them by itself.
    // A fatal one means the client cannot carry on.
    public static void Error(ILogger logger, Error error)
    {
        if (error.IsFatal)
        {
            logger.LogCritical("Kafka fatal error: {Reason}", error.Reason);
        }
    }
}
