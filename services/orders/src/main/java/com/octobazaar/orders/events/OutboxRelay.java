package com.octobazaar.orders.events;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/**
 * Sends the events waiting in the outbox to Kafka, oldest first.
 *
 * Only one orders instance relays at a time. Each run takes a PostgreSQL advisory lock,
 * and an instance that cannot get it skips the run. So two or more replicas are safe and
 * events still leave in the order they were saved.
 *
 * A row is marked sent only after Kafka confirms it. If the process dies between the two,
 * the event goes out again on the next run, and every consumer skips repeats by eventId.
 */
@Component
public class OutboxRelay {

    static final int BATCH_SIZE = 100;
    static final Duration KEEP_SENT_FOR = Duration.ofDays(7);

    private static final Logger log = LoggerFactory.getLogger(OutboxRelay.class);

    private final OutboxStore store;
    private final KafkaTemplate<String, String> kafkaTemplate;
    private final MeterRegistry meterRegistry;

    public OutboxRelay(OutboxStore store, KafkaTemplate<String, String> kafkaTemplate, MeterRegistry meterRegistry) {
        this.store = store;
        this.kafkaTemplate = kafkaTemplate;
        this.meterRegistry = meterRegistry;
        Gauge.builder("orders_outbox_pending_events", store, OutboxStore::countUnsent)
                .description("Events saved in the outbox and not yet sent to Kafka")
                .register(meterRegistry);
    }

    /**
     * Sends one batch. Returns how many events went out.
     * Stops at the first event Kafka refuses, so nothing is sent out of order.
     */
    @Scheduled(fixedDelayString = "${octobazaar.outbox.relay-delay-ms:500}")
    @Transactional
    public int sendPending() {
        if (!store.tryLockRelay()) {
            return 0;
        }

        List<OutboxEvent> pending = store.findUnsent(BATCH_SIZE);
        int sent = 0;
        for (OutboxEvent event : pending) {
            try {
                kafkaTemplate.send(event.topic(), event.messageKey(), event.payload()).get(10, TimeUnit.SECONDS);
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                break;
            } catch (Exception error) {
                log.warn("Kafka did not accept {} for order {}, {} events wait for the next run: {}",
                        event.eventType(), event.messageKey(), pending.size() - sent, error.getMessage());
                break;
            }
            store.markSent(event.id(), Instant.now());
            sentCounter(event.eventType()).increment();
            sent++;
        }

        if (sent > 0) {
            log.info("sent {} events from the outbox", sent);
        }
        return sent;
    }

    /** Sent rows only matter for a while, for checking what went out. */
    @Scheduled(fixedDelayString = "${octobazaar.outbox.cleanup-delay-ms:3600000}")
    @Transactional
    public void deleteOldSentEvents() {
        int deleted = store.deleteSentBefore(Instant.now().minus(KEEP_SENT_FOR));
        if (deleted > 0) {
            log.info("deleted {} outbox events sent more than {} days ago", deleted, KEEP_SENT_FOR.toDays());
        }
    }

    private Counter sentCounter(String eventType) {
        return Counter.builder("orders_outbox_sent_events")
                .description("Events the relay sent to Kafka")
                .tag("type", eventType)
                .register(meterRegistry);
    }
}
