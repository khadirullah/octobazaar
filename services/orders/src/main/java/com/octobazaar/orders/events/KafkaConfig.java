package com.octobazaar.orders.events;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.kafka.listener.CommonErrorHandler;
import org.springframework.kafka.listener.DefaultErrorHandler;
import org.springframework.util.backoff.FixedBackOff;

@Configuration
public class KafkaConfig {

    private static final Logger log = LoggerFactory.getLogger(KafkaConfig.class);

    /**
     * When handling a payment or shipment event fails, for example because the database is
     * briefly down, try again every 3 seconds up to 20 times, then log it and move on.
     */
    @Bean
    public CommonErrorHandler kafkaErrorHandler() {
        DefaultErrorHandler handler = new DefaultErrorHandler(
                (record, error) -> log.error("gave up on the {} event at offset {}: {}",
                        record.topic(), record.offset(), error.getMessage()),
                new FixedBackOff(3000L, 20));
        return handler;
    }
}
