package com.financeai.payment.application.dto;

import java.math.BigDecimal;

/** The parts of an invoice.status_changed(APPROVED) event the payment needs. */
public record ApprovedInvoice(Long invoiceId, String invoiceNumber, String vendorName,
                              BigDecimal amount, String currency) {}
