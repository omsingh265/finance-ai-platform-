package com.financeai.notification.infrastructure.messaging;

import com.fasterxml.jackson.core.JsonProcessingException;
import lombok.extern.slf4j.Slf4j;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.apache.kafka.common.TopicPartition;
import org.apache.kafka.common.serialization.StringSerializer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.kafka.core.DefaultKafkaProducerFactory;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.kafka.core.ProducerFactory;
import org.springframework.kafka.listener.CommonErrorHandler;
import org.springframework.kafka.listener.ConsumerRecordRecoverer;
import org.springframework.kafka.listener.DeadLetterPublishingRecoverer;
import org.springframework.kafka.listener.DefaultErrorHandler;
import org.springframework.kafka.support.ExponentialBackOffWithMaxRetries;

import java.util.HashMap;

/**
 * Every failed record is retried with exponential backoff (1s, 2s, 4s, 8s, 15s) and then parked on
 * {@code <topic>.DLT}. Malformed payloads are not retryable and go there immediately, so one poison
 * message can never block a partition. Spring Boot applies this bean to the listener container factory.
 */
@Slf4j
@Configuration
public class KafkaErrorHandlingConfig {

    @Bean
    public CommonErrorHandler kafkaErrorHandler(ProducerFactory<String, Object> producerFactory) {
        return errorHandler(dltRecoverer(dltTemplate(producerFactory)));
    }

    /** DLT copies keep the original String payload, whatever value serializer the normal producer uses. */
    static KafkaTemplate<String, String> dltTemplate(ProducerFactory<String, Object> producerFactory) {
        var props = new HashMap<>(producerFactory.getConfigurationProperties());
        props.put("key.serializer", StringSerializer.class);
        props.put("value.serializer", StringSerializer.class);
        return new KafkaTemplate<>(new DefaultKafkaProducerFactory<String, String>(props));
    }

    static ConsumerRecordRecoverer dltRecoverer(KafkaTemplate<String, String> template) {
        var publisher = new DeadLetterPublishingRecoverer(template, KafkaErrorHandlingConfig::dltDestination);
        return loggingRecoverer(publisher);
    }

    static ConsumerRecordRecoverer loggingRecoverer(ConsumerRecordRecoverer delegate) {
        return (record, ex) -> {
            log.warn("Publishing to DLT {}.DLT after failure: topic={} partition={} offset={} cause={}",
                    record.topic(), record.topic(), record.partition(), record.offset(), rootMessage(ex));
            delegate.accept(record, ex);
        };
    }

    static DefaultErrorHandler errorHandler(ConsumerRecordRecoverer recoverer) {
        var backOff = new ExponentialBackOffWithMaxRetries(5);
        backOff.setInitialInterval(1_000L);
        backOff.setMultiplier(2.0);
        backOff.setMaxInterval(15_000L);
        var handler = new DefaultErrorHandler(recoverer, backOff);
        handler.addNotRetryableExceptions(JsonProcessingException.class, IllegalArgumentException.class);
        return handler;
    }

    /** Partition -1 lets the producer choose the partition. */
    static TopicPartition dltDestination(ConsumerRecord<?, ?> record, Exception ex) {
        return new TopicPartition(record.topic() + ".DLT", -1);
    }

    private static String rootMessage(Throwable t) {
        var root = t;
        while (root.getCause() != null && root.getCause() != root) root = root.getCause();
        return root.getClass().getSimpleName();
    }
}
