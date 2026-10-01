package com.financeai.notification.application;

import com.financeai.notification.domain.Channel;
import com.financeai.notification.domain.Severity;

/** What the mapper decided to create for one event (not yet persisted). */
public record NotificationDraft(Channel channel, String recipient, String title, String message,
                                Severity severity, String entityType, String entityId) {}
