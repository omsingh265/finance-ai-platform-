package com.financeai.vendor.application;

import com.financeai.vendor.application.dto.*;
import com.financeai.vendor.domain.Vendor;
import com.financeai.vendor.domain.VendorStatus;
import com.financeai.vendor.infrastructure.messaging.VendorEventPublisher;
import com.financeai.vendor.infrastructure.persistence.VendorRepository;
import jakarta.persistence.EntityNotFoundException;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
public class VendorService {

    private final VendorRepository repo;
    private final VendorEventPublisher events;

    public PageResponse<VendorResponse> list(VendorStatus status, String category, String search,
                                              int page, int size) {
        var pageable = PageRequest.of(page, size, Sort.by("createdAt").descending());
        return PageResponse.from(repo.search(status, category, search, pageable)
                .map(VendorResponse::from));
    }

    public VendorResponse getById(Long id) {
        return VendorResponse.from(findOrThrow(id));
    }

    @Transactional
    public VendorResponse create(CreateVendorRequest req, String createdBy) {
        if (repo.existsByEmail(req.email())) {
            throw new IllegalArgumentException("Email already in use: " + req.email());
        }
        if (req.taxId() != null && repo.existsByTaxId(req.taxId())) {
            throw new IllegalArgumentException("Tax ID already in use: " + req.taxId());
        }
        var vendor = Vendor.builder()
                .name(req.name())
                .email(req.email())
                .phone(req.phone())
                .address(req.address())
                .taxId(req.taxId())
                .category(req.category())
                .status(VendorStatus.ACTIVE)
                .createdBy(createdBy)
                .build();
        var saved = repo.save(vendor);
        events.publishCreated(saved);
        return VendorResponse.from(saved);
    }

    @Transactional
    public VendorResponse update(Long id, UpdateVendorRequest req) {
        var vendor = findOrThrow(id);
        if (req.email() != null && repo.existsByEmailAndIdNot(req.email(), id)) {
            throw new IllegalArgumentException("Email already in use: " + req.email());
        }
        if (req.taxId() != null && repo.existsByTaxIdAndIdNot(req.taxId(), id)) {
            throw new IllegalArgumentException("Tax ID already in use: " + req.taxId());
        }
        if (req.name()     != null) vendor.setName(req.name());
        if (req.email()    != null) vendor.setEmail(req.email());
        if (req.phone()    != null) vendor.setPhone(req.phone());
        if (req.address()  != null) vendor.setAddress(req.address());
        if (req.taxId()    != null) vendor.setTaxId(req.taxId());
        if (req.status()   != null) vendor.setStatus(req.status());
        if (req.category() != null) vendor.setCategory(req.category());
        var saved = repo.save(vendor);
        events.publishUpdated(saved);
        return VendorResponse.from(saved);
    }

    @Transactional
    public void delete(Long id) {
        if (!repo.existsById(id)) throw new EntityNotFoundException("Vendor not found: " + id);
        repo.deleteById(id);
        events.publishDeleted(id);
    }

    private Vendor findOrThrow(Long id) {
        return repo.findById(id)
                .orElseThrow(() -> new EntityNotFoundException("Vendor not found: " + id));
    }
}
