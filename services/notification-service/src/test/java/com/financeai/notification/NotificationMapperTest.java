package com.financeai.notification;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.financeai.notification.application.NotificationDraft;
import com.financeai.notification.application.NotificationMapper;
import com.financeai.notification.application.NotificationService;
import com.financeai.notification.domain.Channel;
import com.financeai.notification.domain.Notification;
import com.financeai.notification.domain.Severity;
import com.financeai.notification.infrastructure.persistence.NotificationRepository;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

class NotificationMapperTest {

    ObjectMapper json = new ObjectMapper();
    NotificationMapper mapper = new NotificationMapper();

    List<NotificationDraft> map(String topic, String data) throws Exception {
        return mapper.map(topic, json.readTree("{\"eventId\":\"e1\",\"data\":" + data + "}"));
    }

    @Test
    void approvedIsInfoWithFormattedAmount() throws Exception {
        var out = map("invoice.status_changed",
                "{\"invoiceId\":42,\"invoiceNumber\":\"INV-2026-0042\",\"vendorName\":\"Acme\",\"totalAmount\":2889.00,\"currency\":\"USD\",\"status\":\"APPROVED\"}");
        assertEquals(1, out.size());
        assertEquals("Invoice INV-2026-0042 approved — $2,889.00", out.get(0).title());
        assertEquals(Severity.INFO, out.get(0).severity());
        assertEquals("42", out.get(0).entityId());
    }

    @Test
    void rejectedWarnsPaidSucceedsPendingIgnored() throws Exception {
        String base = "{\"invoiceId\":1,\"invoiceNumber\":\"I\",\"totalAmount\":1,\"currency\":\"USD\",\"reason\":\"dup\",\"status\":\"%s\"}";
        assertEquals(Severity.WARNING, map("invoice.status_changed", base.formatted("REJECTED")).get(0).severity());
        assertEquals(Severity.SUCCESS, map("invoice.status_changed", base.formatted("PAID")).get(0).severity());
        assertTrue(map("invoice.status_changed", base.formatted("PENDING")).isEmpty());
    }

    @Test
    void highRiskAnalysisWarnsAndEmailsFinanceTeam() throws Exception {
        var out = map("invoice.analyzed", "{\"invoiceId\":5,\"riskScore\":85,\"riskLevel\":\"HIGH\",\"summary\":\"bad\"}");
        assertEquals(2, out.size());
        assertEquals(Severity.WARNING, out.get(0).severity());
        assertEquals(Channel.EMAIL, out.get(1).channel());
        assertEquals("finance-team@example.com", out.get(1).recipient());
        assertTrue(map("invoice.analyzed", "{\"invoiceId\":5,\"riskLevel\":\"LOW\"}").isEmpty());
    }

    @Test
    void paymentEventsCreateInAppAndEmail() throws Exception {
        var ok = map("payment.completed", "{\"paymentId\":3,\"reference\":\"PAY-20261001-000003\",\"amount\":10,\"currency\":\"USD\"}");
        assertEquals(List.of(Channel.IN_APP, Channel.EMAIL), ok.stream().map(NotificationDraft::channel).toList());
        assertEquals(Severity.SUCCESS, ok.get(0).severity());
        var bad = map("payment.failed", "{\"paymentId\":4,\"amount\":75000,\"currency\":\"USD\",\"failureReason\":\"limit\"}");
        assertEquals(Severity.ERROR, bad.get(0).severity());
        assertEquals(2, bad.size());
    }

    @Test
    void duplicateEventCreatesNoRows() throws Exception {
        var repo = mock(NotificationRepository.class);
        var service = new NotificationService(repo, mapper, json);
        String msg = "{\"eventId\":\"e1\",\"data\":{\"id\":1,\"invoiceNumber\":\"X\",\"totalAmount\":5}}";
        assertEquals(1, service.handleEvent("invoice.created", msg, "raw"));
        verify(repo, times(1)).save(any(Notification.class));

        when(repo.existsByEventIdAndChannel("e1", Channel.IN_APP)).thenReturn(true);
        assertEquals(0, service.handleEvent("invoice.created", msg, "raw"));
        verify(repo, times(1)).save(any(Notification.class));
    }
}
