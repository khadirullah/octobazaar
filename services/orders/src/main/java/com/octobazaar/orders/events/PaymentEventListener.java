package com.octobazaar.orders.events;

import com.octobazaar.orders.service.PaymentResultService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.json.JsonMapper;

/** Reads payment results from the payments service. */
@Component
public class PaymentEventListener {

    private static final Logger log = LoggerFactory.getLogger(PaymentEventListener.class);

    private final JsonMapper jsonMapper;
    private final PaymentResultService paymentResultService;

    public PaymentEventListener(JsonMapper jsonMapper, PaymentResultService paymentResultService) {
        this.jsonMapper = jsonMapper;
        this.paymentResultService = paymentResultService;
    }

    @KafkaListener(topics = "payment-events", groupId = "orders")
    public void onMessage(String message) {
        IncomingEvent event;
        try {
            event = IncomingEvent.from(jsonMapper.readTree(message));
        } catch (JacksonException | IllegalArgumentException error) {
            // A broken message will never parse, so retrying it would only block the topic.
            log.error("skipped a payment event that could not be read: {}", error.getMessage());
            return;
        }
        paymentResultService.apply(event);
    }
}
