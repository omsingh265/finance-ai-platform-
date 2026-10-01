package com.financeai.notification.application.dto;

import com.financeai.notification.domain.Channel;
import com.financeai.notification.domain.Notification;
import com.financeai.notification.domain.Severity;

import java.time.OffsetDateTime;

public record NotificationResponse(Long id, Channel channel, String recipient, String title, String message,
                                   Severity severity, String entityType, String entityId,
                                   boolean read, OffsetDateTime createdAt) {

    /** @param readByCaller whether the calling user has a read marker for this notification */
    public static NotificationResponse from(Notification n, boolean readByCaller) {
        return new NotificationResponse(n.getId(), n.getChannel(), n.getRecipient(), n.getTitle(), n.getMessage(),
                n.getSeverity(), n.getEntityType(), n.getEntityId(),
                n.isRead() || n.getChannel() == Channel.EMAIL || readByCaller, n.getCreatedAt());
    }
}
