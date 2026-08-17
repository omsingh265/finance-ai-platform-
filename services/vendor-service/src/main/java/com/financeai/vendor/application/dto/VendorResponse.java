package com.financeai.vendor.application.dto;

import com.financeai.vendor.domain.Vendor;
import com.financeai.vendor.domain.VendorStatus;

import java.time.OffsetDateTime;

public record VendorResponse(
        Long id,
        String name,
        String email,
        String phone,
        String address,
        String taxId,
        VendorStatus status,
        String category,
        String createdBy,
        OffsetDateTime createdAt,
        OffsetDateTime updatedAt
) {
    public static VendorResponse from(Vendor v) {
        return new VendorResponse(
                v.getId(), v.getName(), v.getEmail(), v.getPhone(),
                v.getAddress(), v.getTaxId(), v.getStatus(), v.getCategory(),
                v.getCreatedBy(), v.getCreatedAt(), v.getUpdatedAt()
        );
    }
}
