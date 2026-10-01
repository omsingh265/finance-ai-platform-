package com.financeai.invoice.application;

import java.util.Map;

/** In-process event; turned into a Kafka message only after the DB transaction commits. */
public record InvoiceEvent(String topic, String actor, Long invoiceId, Map<String, Object> data) {}
