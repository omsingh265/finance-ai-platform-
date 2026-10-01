package com.financeai.notification.infrastructure.web;

import com.financeai.notification.application.NotificationService;
import com.financeai.notification.application.dto.*;
import com.financeai.notification.domain.Channel;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/notifications")
@RequiredArgsConstructor
public class NotificationController {

    private final NotificationService service;

    @GetMapping
    public PageResponse<NotificationResponse> list(@RequestParam(defaultValue = "false") boolean unreadOnly,
                                                   @RequestParam(required = false) Channel channel,
                                                   @RequestParam(defaultValue = "0") int page,
                                                   @RequestParam(defaultValue = "20") int size,
                                                   Authentication auth) {
        return service.list(unreadOnly, channel, auth.getName(), page, size);
    }

    @GetMapping("/unread-count")
    public Map<String, Long> unreadCount(Authentication auth) {
        return service.unreadCount(auth.getName());
    }

    @PostMapping("/{id}/read")
    public NotificationResponse read(@PathVariable Long id, Authentication auth) {
        return service.markRead(id, auth.getName());
    }

    @PostMapping("/read-all")
    public Map<String, Integer> readAll(Authentication auth) {
        return service.markAllRead(auth.getName());
    }

    @PostMapping("/email")
    @ResponseStatus(HttpStatus.CREATED)
    public NotificationResponse email(@Valid @RequestBody SendEmailRequest req) {
        return service.sendEmail(req);
    }
}
