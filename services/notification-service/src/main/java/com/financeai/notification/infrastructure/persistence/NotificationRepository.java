package com.financeai.notification.infrastructure.persistence;

import com.financeai.notification.domain.Channel;
import com.financeai.notification.domain.Notification;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Collection;
import java.util.Set;

/** Read state is per user: "unread for U" = not globally read, not EMAIL, and no notification_reads row for U. */
public interface NotificationRepository extends JpaRepository<Notification, Long> {

    boolean existsByEventIdAndChannel(String eventId, Channel channel);

    @Query("""
            select count(n) from Notification n
            where n.read = false and n.channel <> com.financeai.notification.domain.Channel.EMAIL
              and not exists (select 1 from NotificationRead r
                              where r.notificationId = n.id and r.userEmail = :email)
            """)
    long countUnread(@Param("email") String email);

    @Query("""
            select n from Notification n
            where (:channel is null or n.channel = :channel)
              and (:unreadOnly = false or (n.read = false
                   and not exists (select 1 from NotificationRead r
                                   where r.notificationId = n.id and r.userEmail = :email)))
            """)
    Page<Notification> search(@Param("unreadOnly") boolean unreadOnly, @Param("channel") Channel channel,
                              @Param("email") String email, Pageable pageable);

    /** Which of these notifications has this user read? */
    @Query("select r.notificationId from NotificationRead r where r.userEmail = :email and r.notificationId in :ids")
    Set<Long> findReadIds(@Param("email") String email, @Param("ids") Collection<Long> ids);

    @Modifying
    @Query(value = """
            insert into notification.notification_reads (notification_id, user_email)
            values (:id, :email) on conflict do nothing
            """, nativeQuery = true)
    int markRead(@Param("id") Long id, @Param("email") String email);

    /** Marks every unread in-app notification as read for this user; returns how many changed. */
    @Modifying
    @Query(value = """
            insert into notification.notification_reads (notification_id, user_email)
            select n.id, :email from notification.notifications n
            where n.is_read = false and n.channel <> 'EMAIL'
            on conflict do nothing
            """, nativeQuery = true)
    int markAllRead(@Param("email") String email);
}
