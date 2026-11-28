using Confluent.Kafka;

namespace Octobazaar.Payments.Kafka;

// Reads order-events as consumer group "payments" for as long as the app runs.
//
// The offset is committed only after an event is fully handled. If the pod
// dies halfway, Kafka hands the same event to the next pod, and the
// processed_events table stops it from being charged twice.
public sealed class OrderEventsConsumer(Settings settings, PaymentProcessor processor, ILogger<OrderEventsConsumer> logger) : BackgroundService
{
    private static readonly TimeSpan RetryDelay = TimeSpan.FromSeconds(5);

    // Consume() blocks a thread, so the loop gets its own instead of a request thread.
    protected override Task ExecuteAsync(CancellationToken stoppingToken) =>
        Task.Factory.StartNew(() => ConsumeLoop(stoppingToken), stoppingToken, TaskCreationOptions.LongRunning, TaskScheduler.Default);

    private void ConsumeLoop(CancellationToken stoppingToken)
    {
        using var consumer = new ConsumerBuilder<string, string>(new ConsumerConfig
        {
            BootstrapServers = string.Join(',', settings.KafkaBrokers),
            GroupId = "payments",
            ClientId = "payments",
            EnableAutoCommit = false,
            AutoOffsetReset = AutoOffsetReset.Earliest,
        })
        .SetLogHandler((_, message) => KafkaLogging.Log(logger, message))
        .SetErrorHandler((_, error) => KafkaLogging.Error(logger, error))
        .Build();

        consumer.Subscribe(Topics.OrderEvents);
        logger.LogInformation("Reading {Topic} as consumer group payments", Topics.OrderEvents);

        try
        {
            while (!stoppingToken.IsCancellationRequested)
            {
                ConsumeResult<string, string>? message = null;
                try
                {
                    message = consumer.Consume(stoppingToken);
                    if (message?.Message is null)
                    {
                        continue;
                    }

                    var orderEvent = OrderEvent.TryParse(message.Message.Value);
                    if (orderEvent is null)
                    {
                        logger.LogError("Skipped a message at offset {Offset} that is not a valid event", message.Offset.Value);
                        PaymentMetrics.EventsHandled.WithLabels("unknown", "invalid").Inc();
                        consumer.Commit(message);
                        continue;
                    }

                    var result = processor.HandleAsync(orderEvent, stoppingToken).GetAwaiter().GetResult();
                    PaymentMetrics.EventsHandled.WithLabels(orderEvent.Type, result).Inc();
                    consumer.Commit(message);
                }
                catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
                {
                    break;
                }
                catch (ConsumeException error)
                {
                    // Usually the topic does not exist yet or the broker is down. Wait and try again.
                    logger.LogWarning("Could not read {Topic}: {Reason}. Trying again in {Seconds} seconds",
                        Topics.OrderEvents, error.Error.Reason, RetryDelay.TotalSeconds);
                    Wait(RetryDelay, stoppingToken);
                }
                catch (Exception error)
                {
                    // The database or Kafka failed while handling the event. Go back to the
                    // same offset so the event is tried again rather than skipped.
                    logger.LogError(error, "Handling the event at offset {Offset} failed. Trying again in {Seconds} seconds",
                        message?.Offset.Value, RetryDelay.TotalSeconds);
                    if (message is not null)
                    {
                        consumer.Seek(message.TopicPartitionOffset);
                    }
                    Wait(RetryDelay, stoppingToken);
                }
            }
        }
        finally
        {
            // Leave the group straight away, so Kafka hands the partitions to another pod
            // now rather than after the session timeout.
            consumer.Close();
            logger.LogInformation("Left consumer group payments");
        }
    }

    private static void Wait(TimeSpan delay, CancellationToken stoppingToken)
    {
        stoppingToken.WaitHandle.WaitOne(delay);
    }
}
