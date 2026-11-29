package com.octobazaar.invoices

import org.apache.kafka.clients.consumer.ConsumerConfig
import org.apache.kafka.clients.consumer.ConsumerRecord
import org.apache.kafka.clients.consumer.KafkaConsumer
import org.apache.kafka.clients.consumer.OffsetAndMetadata
import org.apache.kafka.common.TopicPartition
import org.apache.kafka.common.serialization.ByteArrayDeserializer
import org.apache.kafka.common.serialization.StringDeserializer
import org.slf4j.LoggerFactory
import java.time.Duration
import java.time.Instant
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Reads order-events as consumer group `invoices`, on its own thread.
 *
 * Each message is handled, then its offset is committed. A message is never
 * skipped because PostgreSQL or the PDF folder is down: the consumer waits and
 * tries the same message again, up to 30 seconds between tries.
 */
class OrderEventConsumer(
    brokers: String,
    private val issuer: Issuer,
    private val metrics: Metrics,
) {
    private val log = LoggerFactory.getLogger(OrderEventConsumer::class.java)
    private val stopAsked = CountDownLatch(1)
    private val thread = Thread(::run, "order-events-consumer")

    private val consumer = KafkaConsumer<String, ByteArray>(
        mapOf(
            ConsumerConfig.BOOTSTRAP_SERVERS_CONFIG to brokers,
            ConsumerConfig.GROUP_ID_CONFIG to CONSUMER_GROUP,
            ConsumerConfig.CLIENT_ID_CONFIG to "invoices",
            // A new group starts at the oldest message, so orders paid before
            // this service existed still get their invoices.
            ConsumerConfig.AUTO_OFFSET_RESET_CONFIG to "earliest",
            // Offsets are committed by hand, only after the document is saved.
            ConsumerConfig.ENABLE_AUTO_COMMIT_CONFIG to false,
            // Few messages per poll, so a shutdown never waits on a long batch.
            ConsumerConfig.MAX_POLL_RECORDS_CONFIG to 20,
        ),
        StringDeserializer(),
        ByteArrayDeserializer(),
    )

    fun start() {
        thread.start()
    }

    /** Finishes the message in hand, leaves the consumer group and returns. */
    fun stop(wait: Duration) {
        stopAsked.countDown()
        thread.join(wait.toMillis())
        if (thread.isAlive) log.warn("the Kafka consumer did not stop in time")
    }

    private val stopping: Boolean get() = stopAsked.count == 0L

    private fun run() {
        log.info("reading order-events as consumer group invoices")
        try {
            consumer.subscribe(listOf(ORDER_EVENTS_TOPIC))
            reading@ while (!stopping) {
                val records = try {
                    consumer.poll(Duration.ofMillis(500))
                } catch (problem: Exception) {
                    log.atWarn().setCause(problem).log("Kafka read failed")
                    // Avoid a busy loop while the broker is away.
                    if (stopAsked.await(1, TimeUnit.SECONDS)) break@reading
                    continue@reading
                }
                for (record in records) {
                    if (!handleWithRetry(record)) {
                        // Stopping before the message was handled. It is not
                        // committed, so the next consumer in the group reads it again.
                        break@reading
                    }
                    commit(record)
                    if (stopping) break@reading
                }
            }
        } finally {
            // Closing leaves the group, so Kafka hands the partitions to another
            // copy at once instead of after the session timeout.
            try {
                consumer.close(Duration.ofSeconds(10))
                log.info("left consumer group invoices")
            } catch (problem: Exception) {
                log.atWarn().setCause(problem).log("the Kafka consumer did not close cleanly")
            }
        }
    }

    private fun commit(record: ConsumerRecord<String, ByteArray>) {
        try {
            val partition = TopicPartition(record.topic(), record.partition())
            consumer.commitSync(mapOf(partition to OffsetAndMetadata(record.offset() + 1)))
        } catch (problem: Exception) {
            log.atWarn()
                .addKeyValue("offset", record.offset())
                .addKeyValue("error", problem.message)
                .log("could not commit the offset, the event may be read again")
        }
    }

    /** Returns false only when asked to stop before the message was handled. */
    private fun handleWithRetry(record: ConsumerRecord<String, ByteArray>): Boolean {
        var waitSeconds = 1L
        while (true) {
            try {
                val handled = issuer.handle(record.value() ?: ByteArray(0), Instant.now())
                report(handled, record.offset())
                return true
            } catch (problem: Exception) {
                log.atError()
                    .addKeyValue("offset", record.offset())
                    .addKeyValue("error", problem.message ?: problem.javaClass.simpleName)
                    .addKeyValue("retryIn", "${waitSeconds}s")
                    .log("could not make the document, retrying")
                if (stopAsked.await(waitSeconds, TimeUnit.SECONDS)) return false
                waitSeconds = (waitSeconds * 2).coerceAtMost(30)
            }
        }
    }

    private fun report(handled: Handled, offset: Long) {
        metrics.kafkaEvent(handled.eventType, handled.outcome)
        when (handled.outcome) {
            Outcome.APPLIED -> {
                val kind = kindFor(handled.eventType)
                kind?.let(metrics::issued)
                log.atInfo()
                    .addKeyValue("eventId", handled.eventId)
                    .addKeyValue("orderId", handled.orderId)
                    .addKeyValue("number", handled.number)
                    .log(if (kind == DocumentKind.CREDIT_NOTE) "credit note made" else "invoice made")
            }
            Outcome.DUPLICATE -> log.atInfo()
                .addKeyValue("eventId", handled.eventId)
                .addKeyValue("orderId", handled.orderId)
                .log("skipped an event already handled")
            Outcome.INVALID -> log.atError()
                .addKeyValue("offset", offset)
                .addKeyValue("eventId", handled.eventId)
                .addKeyValue("error", handled.problem)
                .log("skipped an event that cannot be applied")
            Outcome.IGNORED -> Unit
        }
    }
}
