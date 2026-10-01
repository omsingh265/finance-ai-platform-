package com.financeai.notification.domain;

import jakarta.persistence.*;
import lombok.*;

import java.io.Serializable;
import java.time.OffsetDateTime;

/** "User X has read notification N". */
@Entity
@Table(name = "notification_reads", schema = "notification")
@IdClass(NotificationRead.Key.class)
@Getter
@Setter
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class NotificationRead {

    @Id
    @Column(name = "notification_id")
    private Long notificationId;

    @Id
    @Column(name = "user_email")
    private String userEmail;

    @Builder.Default
    @Column(name = "read_at", nullable = false)
    private OffsetDateTime readAt = OffsetDateTime.now();

    @Getter
    @Setter
    @NoArgsConstructor
    @AllArgsConstructor
    @EqualsAndHashCode
    public static class Key implements Serializable {
        private Long notificationId;
        private String userEmail;
    }
}
