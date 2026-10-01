package com.financeai.notification.application;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.financeai.notification.application.dto.*;
import com.financeai.notification.domain.Channel;
import com.financeai.notification.domain.Notification;
import com.financeai.notification.domain.Severity;
import com.financeai.notification.infrastructure.persistence.NotificationRepository;
import jakarta.persistence.EntityNotFoundException;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.domain.Sort;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.Map;
import java.util.Set;

@Slf4j
@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
public class NotificationService {

    private final NotificationRepository repo;
    private final NotificationMapper mapper;
    private final ObjectMapper json;

    public PageResponse<NotificationResponse> list(boolean unreadOnly, Channel channel, String userEmail,
                                                   int page, int size) {
        var pageable = Paging.of(page, size, Sort.by(Sort.Direction.DESC, "createdAt", "id"));
        var result = repo.search(unreadOnly, channel, userEmail, pageable);
        var ids = result.getContent().stream().map(Notification::getId).toList();
        Set<Long> readByUser = ids.isEmpty() ? Set.of() : repo.findReadIds(userEmail, ids);
        return PageResponse.from(result.map(n -> NotificationResponse.from(n, readByUser.contains(n.getId()))));
    }

    public Map<String, Long> unreadCount(String userEmail) {
        return Map.of("count", repo.countUnread(userEmail));
    }

    @Transactional
    public NotificationResponse markRead(Long id, String userEmail) {
        var n = repo.findById(id).orElseThrow(() -> new EntityNotFoundException("Notification not found: " + id));
        repo.markRead(id, userEmail);
        return NotificationResponse.from(n, true);
    }

    @Transactional
    public Map<String, Integer> markAllRead(String userEmail) {
        return Map.of("updated", repo.markAllRead(userEmail));
    }

    @Transactional
    public NotificationResponse sendEmail(SendEmailRequest req) {
        return NotificationResponse.from(
                saveEmail(req.to(), req.subject(), req.body(), null, null, null, Severity.INFO), true);
    }

    /** Handles one Kafka event; safe to call twice with the same eventId. Returns rows created. */
    @Transactional
    public int handleEvent(String topic, String message, String fallbackEventId) throws JsonProcessingException {
        // malformed JSON propagates: the Kafka error handler dead-letters it instead of dropping it silently
        JsonNode event = json.readTree(message);
        String eventId = truncate(event.path("eventId").asText(fallbackEventId), 100);
        int created = 0;
        for (var draft : mapper.map(topic, event)) {
            if (repo.existsByEventIdAndChannel(eventId, draft.channel())) continue;
            if (draft.channel() == Channel.EMAIL) {
                saveEmail(draft.recipient(), draft.title(), draft.message(),
                        draft.entityType(), draft.entityId(), eventId, draft.severity());
            } else {
                repo.save(Notification.builder().channel(draft.channel()).recipient(draft.recipient())
                        .title(truncate(draft.title(), 255)).message(draft.message()).severity(draft.severity())
                        .entityType(draft.entityType()).entityId(draft.entityId()).eventId(eventId).build());
            }
            created++;
        }
        return created;
    }

    // Emails are an outbox, not an inbox: stored as already read so they never inflate the bell counter.
    private Notification saveEmail(String to, String subject, String body, String entityType, String entityId,
                                   String eventId, Severity severity) {
        log.info("SIMULATED EMAIL to={} subject=\"{}\"", clean(to), clean(subject));
        return repo.save(Notification.builder().channel(Channel.EMAIL).recipient(truncate(to, 255))
                .title(truncate(subject, 255)).message(body)
                .severity(severity).entityType(entityType).entityId(entityId).eventId(eventId).read(true).build());
    }

    /** Strips control characters (CR/LF above all) so user text cannot forge log lines. */
    public static String clean(String s) {
        return s == null ? null : s.replaceAll("[\\p{Cntrl}]", " ");
    }

    private static String truncate(String s, int max) {
        return s == null || s.length() <= max ? s : s.substring(0, max);
    }
}
