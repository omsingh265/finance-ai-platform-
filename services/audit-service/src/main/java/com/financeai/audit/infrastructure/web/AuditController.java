package com.financeai.audit.infrastructure.web;

import com.financeai.audit.application.AuditQueryService;
import com.financeai.audit.application.dto.*;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

/** Read-only on purpose: the audit trail has no update/delete endpoints. */
@RestController
@RequestMapping("/audit")
@RequiredArgsConstructor
public class AuditController {

    private final AuditQueryService service;

    @GetMapping
    public PageResponse<AuditLogResponse> list(@RequestParam(required = false) String entityType,
                                               @RequestParam(required = false) String entityId,
                                               @RequestParam(required = false) String eventType,
                                               @RequestParam(required = false) String actor,
                                               @RequestParam(required = false) String search,
                                               @RequestParam(defaultValue = "0") int page,
                                               @RequestParam(defaultValue = "20") int size) {
        return service.search(entityType, entityId, eventType, actor, search, page, size);
    }

    @GetMapping("/stats")
    public AuditStats stats() {
        return service.stats();
    }
}
