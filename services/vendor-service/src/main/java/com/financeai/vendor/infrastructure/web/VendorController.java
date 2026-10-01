package com.financeai.vendor.infrastructure.web;

import com.financeai.vendor.application.VendorService;
import com.financeai.vendor.application.dto.*;
import com.financeai.vendor.domain.VendorStatus;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/vendors")
@RequiredArgsConstructor
public class VendorController {

    private final VendorService service;

    @GetMapping
    public PageResponse<VendorResponse> list(
            @RequestParam(required = false) VendorStatus status,
            @RequestParam(required = false) String category,
            @RequestParam(required = false) String search,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size
    ) {
        return service.list(status, category, search, page, size);
    }

    @GetMapping("/{id}")
    public VendorResponse get(@PathVariable Long id) {
        return service.getById(id);
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public VendorResponse create(
            @Valid @RequestBody CreateVendorRequest req,
            Authentication auth
    ) {
        return service.create(req, auth.getName());
    }

    @PutMapping("/{id}")
    public VendorResponse update(
            @PathVariable Long id,
            @Valid @RequestBody UpdateVendorRequest req
    ) {
        return service.update(id, req);
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(@PathVariable Long id) {
        service.delete(id);
    }
}
