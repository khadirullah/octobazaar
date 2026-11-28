using Confluent.Kafka;

namespace Octobazaar.Payments.Kafka;

public sealed class PaymentEventsProducer : IDisposable
{
    private readonly IProducer<string, string> producer;
    private readonly ILogger<PaymentEventsProducer> logger;

    public PaymentEventsProducer(Settings settings, ILogger<PaymentEventsProducer> logger)
    {
        this.logger = logger;
        producer = new ProducerBuilder<string, string>(new ProducerConfig
        {
            BootstrapServers = string.Join(',', settings.KafkaBrokers),
            ClientId = "payments",
            // Wait until every in-sync replica has the message, and never write it twice on a retry.
            Acks = Acks.All,
            EnableIdempotence = true,
            MessageTimeoutMs = 10_000,
        })
        .SetLogHandler((_, message) => KafkaLogging.Log(logger, message))
        .SetErrorHandler((_, error) => KafkaLogging.Error(logger, error))
        .Build();
    }

    // The key is the order id, so every event for one order lands on the same partition, in order.
    public async Task PublishAsync(PaymentEvent paymentEvent, CancellationToken cancellationToken)
    {
        var message = new Message<string, string>
        {
            Key = JsonText.AsString(paymentEvent.OrderId),
            Value = paymentEvent.ToJson(),
        };
        var result = await producer.ProduceAsync(Topics.PaymentEvents, message, cancellationToken);
        logger.LogInformation("Published {Type} for order {OrderId} at offset {Offset}",
            paymentEvent.Type, message.Key, result.Offset.Value);
    }

    public void Dispose()
    {
        producer.Flush(TimeSpan.FromSeconds(5));
        producer.Dispose();
    }
}
