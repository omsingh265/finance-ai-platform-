package com.financeai.invoice.application.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record RejectInvoiceRequest(@NotBlank @Size(max = 2000) String reason) {}
