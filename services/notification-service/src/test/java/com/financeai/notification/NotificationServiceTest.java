package com.financeai.notification;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.financeai.notification.application.InvalidRequestException;
import com.financeai.notification.application.NotificationMapper;
import com.financeai.notification.application.NotificationService;
import com.financeai.notification.application.dto.SendEmailRequest;
import com.financeai.notification.domain.Channel;
import com.financeai.notification.domain.Notification;
import com.financeai.notification.infrastructure.persistence.NotificationRepository;
import jakarta.persistence.EntityNotFoundException;
import jakarta.validation.Validation;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.Pageable;

import java.util.List;
import java.util.Optional;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

class NotificationServiceTest {

    NotificationRepository repo = mock(NotificationRepository.class);
    NotificationService service = new NotificationService(repo, new NotificationMapper(), new ObjectMapper());

    private Notification inApp(long id) {
        return Notification.builder().id(id).channel(Channel.IN_APP).recipient("ALL").title("t").message("m").build();
    }

    @Test
    void unreadCountAndReadActionsAreScopedToTheCaller() {
        when(repo.countUnread("alice@x.com")).thenReturn(4L);
        assertEquals(4L, service.unreadCount("alice@x.com").get("count"));
        verify(repo).countUnread("alice@x.com");

        when(repo.markAllRead("bob@x.com")).thenReturn(7);
        assertEquals(7, service.markAllRead("bob@x.com").get("updated"));

        when(repo.findById(1L)).thenReturn(Optional.of(inApp(1)));
        assertTrue(service.markRead(1L, "bob@x.com").read());
        verify(repo).markRead(1L, "bob@x.com");
    }

    @Test
    void markReadOfUnknownNotificationIs404() {
        when(repo.findById(9L)).thenReturn(Optional.empty());
        assertThrows(EntityNotFoundException.class, () -> service.markRead(9L, "a@x.com"));
        verify(repo, never()).markRead(any(), anyString());
    }

    @Test
    void listFlagsOnlyWhatTheCallerHasRead() {
        var a = inApp(1);
        var b = inApp(2);
        when(repo.search(eq(false), eq(null), eq("alice@x.com"), any(Pageable.class))).thenReturn(new PageImpl<>(List.of(a, b)));
        when(repo.findReadIds(eq("alice@x.com"), anyCollection())).thenReturn(Set.of(2L));

        var page = service.list(false, null, "alice@x.com", 0, 20);

        assertFalse(page.content().get(0).read());
        assertTrue(page.content().get(1).read());
    }

    @Test
    void emailRowsAndLegacyReadRowsCountAsRead() {
        var email = Notification.builder().id(3L).channel(Channel.EMAIL).recipient("x@y.z").title("t").message("m").build();
        var legacy = inApp(4);
        legacy.setRead(true);
        when(repo.search(eq(false), eq(null), anyString(), any(Pageable.class))).thenReturn(new PageImpl<>(List.of(email, legacy)));
        when(repo.findReadIds(anyString(), anyCollection())).thenReturn(Set.of());
        var page = service.list(false, null, "a@x.com", 0, 20);
        assertTrue(page.content().get(0).read());
        assertTrue(page.content().get(1).read());
    }

    @Test
    void negativePageIs400() {
        assertThrows(InvalidRequestException.class, () -> service.list(false, null, "a@x.com", -1, 20));
    }

    @Test
    void malformedEventThrowsSoItIsDeadLettered() {
        assertThrows(JsonProcessingException.class, () -> service.handleEvent("invoice.created", "{nope", "raw"));
        verifyNoInteractions(repo);
    }

    @Test
    void logLinesCannotBeForgedThroughUserText() {
        assertEquals("a  b c", NotificationService.clean("a\r\nb c"));
        assertFalse(NotificationService.clean("x\r\nINFO forged").contains("\n"));
        assertFalse(NotificationService.clean("x\r\nINFO forged").contains("\r"));
    }

    @Test
    void emailRequestValidation() {
        var v = Validation.buildDefaultValidatorFactory().getValidator();
        assertTrue(v.validate(new SendEmailRequest("a@b.com", "hi", "body")).isEmpty());
        assertFalse(v.validate(new SendEmailRequest("not-an-email", "hi", "body")).isEmpty());
        assertFalse(v.validate(new SendEmailRequest("a@b.com", "s".repeat(201), "body")).isEmpty());
        assertFalse(v.validate(new SendEmailRequest("a@b.com", "hi", "b".repeat(5001))).isEmpty());
        assertTrue(v.validate(new SendEmailRequest("a@b.com", "s".repeat(200), "b".repeat(5000))).isEmpty());
    }
}
