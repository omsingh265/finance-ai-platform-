package com.financeai.invoice.application;

import com.financeai.invoice.application.dto.InvoiceResponse;
import com.financeai.invoice.application.dto.InvoiceResponse.Finding;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.financeai.invoice.domain.Invoice;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;

import java.util.List;

@Slf4j
@Component
@RequiredArgsConstructor
public class InvoiceMapper {

    private final ObjectMapper objectMapper;

    public InvoiceResponse toResponse(Invoice i) {
        return new InvoiceResponse(
                i.getId(), i.getInvoiceNumber(), i.getVendorId(), i.getVendorName(),
                i.getIssueDate(), i.getDueDate(), i.getCurrency(),
                i.getSubtotal(), i.getTaxAmount(), i.getTotalAmount(),
                i.getStatus(), i.getSource(), i.getDocumentKey(), i.getExtractionConfidence(),
                i.getRiskScore(), i.getRiskLevel(), i.getAiSummary(),
                findings(i.getRiskFlags()), i.getComplianceOk(), findings(i.getComplianceIssues()),
                i.getRejectionReason(), i.getApprovedBy(), i.getApprovedAt(), i.getPaidAt(), i.getPaymentId(),
                i.getItems().stream()
                        .map(it -> new InvoiceResponse.ItemResponse(it.getId(), it.getDescription(),
                                it.getQuantity(), it.getUnitPrice(), it.getLineTotal()))
                        .toList(),
                i.getCreatedBy(), i.getCreatedAt(), i.getUpdatedAt());
    }

    /** null (not analyzed yet) stays null; bad JSON degrades to an empty list. */
    private List<Finding> findings(String json) {
        if (json == null) return null;
        try {
            return objectMapper.readValue(json, new TypeReference<>() {});
        } catch (Exception e) {
            log.warn("Unreadable findings JSON: {}", e.getMessage());
            return List.of();
        }
    }
}
