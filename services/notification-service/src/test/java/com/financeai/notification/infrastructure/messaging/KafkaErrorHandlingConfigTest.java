package com.financeai.notification.infrastructure.messaging;

import com.fasterxml.jackson.core.JsonParseException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.apache.kafka.clients.consumer.Consumer;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.junit.jupiter.api.Test;
import org.springframework.kafka.listener.ConsumerRecordRecoverer;
import org.springframework.kafka.listener.ListenerExecutionFailedException;
import org.springframework.kafka.listener.MessageListenerContainer;

import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;

class KafkaErrorHandlingConfigTest {

    private final ConsumerRecord<String, String> record = new ConsumerRecord<>("some.topic", 2, 41L, "k", "{bad");

    @Test
    void destinationIsTopicDltWithProducerChosenPartition() {
        var tp = KafkaErrorHandlingConfig.dltDestination(record, new RuntimeException());
        assertEquals("some.topic.DLT", tp.topic());
        assertEquals(-1, tp.partition());
    }

    @Test
    void malformedJsonGoesStraightToRecovererWithoutRetry() throws Exception {
        List<ConsumerRecord<?, ?>> recovered = new ArrayList<>();
        ConsumerRecordRecoverer recoverer = (r, e) -> recovered.add(r);
        var handler = KafkaErrorHandlingConfig.errorHandler(recoverer);

        Exception parse;
        try {
            new ObjectMapper().readTree("{bad");
            parse = null;
        } catch (Exception e) {
            parse = e;
        }
        assertInstanceOf(JsonParseException.class, parse);
        var wrapped = new ListenerExecutionFailedException("boom", parse);

        boolean handled = handler.handleOne(wrapped, record, mock(Consumer.class), mock(MessageListenerContainer.class));

        assertTrue(handled, "non-retryable failure must be recovered (sent to DLT) on the first attempt");
        assertEquals(1, recovered.size());
    }

    @Test
    void illegalArgumentIsAlsoNotRetryable() {
        List<ConsumerRecord<?, ?>> recovered = new ArrayList<>();
        var handler = KafkaErrorHandlingConfig.errorHandler((r, e) -> recovered.add(r));
        var wrapped = new ListenerExecutionFailedException("boom", new IllegalArgumentException("bad data"));
        assertTrue(handler.handleOne(wrapped, record, mock(Consumer.class), mock(MessageListenerContainer.class)));
        assertEquals(1, recovered.size());
    }

    @Test
    void transientFailureIsRetriedNotRecoveredImmediately() {
        List<ConsumerRecord<?, ?>> recovered = new ArrayList<>();
        var handler = KafkaErrorHandlingConfig.errorHandler((r, e) -> recovered.add(r));
        var wrapped = new ListenerExecutionFailedException("boom", new IllegalStateException("db down"));
        assertFalse(handler.handleOne(wrapped, record, mock(Consumer.class), mock(MessageListenerContainer.class)));
        assertTrue(recovered.isEmpty());
    }

    @Test
    void loggingRecovererDelegates() {
        List<ConsumerRecord<?, ?>> recovered = new ArrayList<>();
        KafkaErrorHandlingConfig.loggingRecoverer((r, e) -> recovered.add(r)).accept(record, new RuntimeException("x"));
        assertEquals(1, recovered.size());
    }
}
