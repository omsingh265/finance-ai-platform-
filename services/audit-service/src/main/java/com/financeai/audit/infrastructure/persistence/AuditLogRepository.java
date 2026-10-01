package com.financeai.audit.infrastructure.persistence;

import com.financeai.audit.domain.AuditLog;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.data.jpa.repository.Query;

import java.time.OffsetDateTime;
import java.util.List;

public interface AuditLogRepository extends JpaRepository<AuditLog, Long>, JpaSpecificationExecutor<AuditLog> {

    boolean existsByEventId(String eventId);

    long countByOccurredAtAfter(OffsetDateTime since);

    @Query("select a.eventType, count(a) from AuditLog a group by a.eventType")
    List<Object[]> countByEventType();

    @Query("select a.entityType, count(a) from AuditLog a group by a.entityType")
    List<Object[]> countByEntityType();
}
