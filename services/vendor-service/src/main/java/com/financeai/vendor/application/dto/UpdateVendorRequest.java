package com.financeai.vendor.application.dto;

import com.financeai.vendor.domain.VendorStatus;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.Size;

public record UpdateVendorRequest(
        @Size(max = 255) String name,
        @Email @Size(max = 255) String email,
        @Size(max = 50) String phone,
        String address,
        @Size(max = 100) String taxId,
        VendorStatus status,
        @Size(max = 100) String category
) {}
