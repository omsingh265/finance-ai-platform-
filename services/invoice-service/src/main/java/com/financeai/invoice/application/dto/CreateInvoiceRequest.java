package com.financeai.invoice.application.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

public record CreateInvoiceRequest(
        @NotBlank @Size(max = 100) String invoiceNumber,
        Long vendorId,
        @NotBlank @Size(max = 255) String vendorName,
        @NotNull LocalDate issueDate,
        @NotNull LocalDate dueDate,
        @Pattern(regexp = "^[A-Za-z]{3}$", message = "must be a 3-letter currency code") String currency,
        @PositiveOrZero @Digits(integer = 10, fraction = 2) BigDecimal taxAmount,
        @NotEmpty @Size(max = 200) @Valid List<Item> items
) {
    @AssertTrue(message = "dueDate must not be before issueDate")
    public boolean isDueDateValid() {
        return issueDate == null || dueDate == null || !dueDate.isBefore(issueDate);
    }

    public record Item(
            @NotBlank @Size(max = 500) String description,
            @NotNull @Positive @Digits(integer = 9, fraction = 3) BigDecimal quantity,
            @NotNull @Positive @Digits(integer = 10, fraction = 2) BigDecimal unitPrice
    ) {}
}
