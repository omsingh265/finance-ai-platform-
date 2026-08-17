package com.financeai.vendor.application.dto;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record CreateVendorRequest(
        @NotBlank @Size(max = 255) String name,
        @NotBlank @Email @Size(max = 255) String email,
        @Size(max = 50) String phone,
        String address,
        @Size(max = 100) String taxId,
        @Size(max = 100) String category
) {}
