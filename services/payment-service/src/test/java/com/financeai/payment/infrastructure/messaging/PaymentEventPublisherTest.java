package com.financeai.payment.infrastructure.messaging;

import com.financeai.payment.domain.Payment;
import com.financeai.payment.domain.PaymentStatus;
import org.apache.kafka.common.KafkaException;
import org.junit.jupiter.api.Test;
import org.springframework.kafka.core.KafkaTemplate;

import java.math.BigDecimal;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;

class PaymentEventPublisherTest {

    @Test
    @SuppressWarnings("unchecked")
    void brokerOutageIsLoggedNotThrown() {
        KafkaTemplate<String, Object> template = mock(KafkaTemplate.class);
        when(template.send(anyString(), anyString(), any())).thenThrow(new KafkaException("down"));
        var p = Payment.builder().id(1L).invoiceId(2L).amount(BigDecimal.TEN).status(PaymentStatus.COMPLETED).build();
        assertDoesNotThrow(() -> new PaymentEventPublisher(template).publish(p, "payment-service"));
        verify(template).send(eq("payment.completed"), eq("1"), any());
    }
}
