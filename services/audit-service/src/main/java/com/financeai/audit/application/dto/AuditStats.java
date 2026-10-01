package com.financeai.audit.application.dto;

import java.util.Map;

public record AuditStats(long total, long last24h, Map<String, Long> byEventType, Map<String, Long> byEntityType) {}
