package com.financeai.audit.application;

import com.financeai.audit.application.dto.*;
import com.financeai.audit.domain.AuditLog;
import com.financeai.audit.infrastructure.persistence.AuditLogRepository;
import jakarta.persistence.criteria.Predicate;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Sort;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
public class AuditQueryService {

    private final AuditLogRepository repo;

    public PageResponse<AuditLogResponse> search(String entityType, String entityId, String eventType,
                                                 String actor, String search, int page, int size) {
        Specification<AuditLog> spec = (root, q, cb) -> {
            List<Predicate> p = new ArrayList<>();
            if (has(entityType)) p.add(cb.equal(root.get("entityType"), entityType));
            if (has(entityId)) p.add(cb.equal(root.get("entityId"), entityId));
            if (has(eventType)) p.add(cb.equal(root.get("eventType"), eventType));
            if (has(actor)) p.add(cb.equal(root.get("actor"), actor));
            if (has(search)) {
                String like = "%" + escapeLike(search.trim().toLowerCase()) + "%";
                p.add(cb.or(
                        cb.like(cb.lower(root.get("eventType")), like, '\\'),
                        cb.like(cb.lower(root.get("entityId")), like, '\\'),
                        cb.like(cb.lower(root.get("actor")), like, '\\')));
            }
            return cb.and(p.toArray(new Predicate[0]));
        };
        var pageable = Paging.of(page, size, Sort.by(Sort.Direction.DESC, "occurredAt", "id"));
        return PageResponse.from(repo.findAll(spec, pageable).map(AuditLogResponse::from));
    }

    public AuditStats stats() {
        return new AuditStats(repo.count(), repo.countByOccurredAtAfter(OffsetDateTime.now().minusHours(24)),
                toMap(repo.countByEventType()), toMap(repo.countByEntityType()));
    }

    private static Map<String, Long> toMap(List<Object[]> rows) {
        Map<String, Long> m = new LinkedHashMap<>();
        rows.stream().sorted((a, b) -> ((Long) b[1]).compareTo((Long) a[1]))
                .forEach(r -> m.put(String.valueOf(r[0]), (Long) r[1]));
        return m;
    }

    /** User input must not act as LIKE wildcards. */
    public static String escapeLike(String s) {
        return s.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_");
    }

    private static boolean has(String s) {
        return s != null && !s.isBlank();
    }
}
