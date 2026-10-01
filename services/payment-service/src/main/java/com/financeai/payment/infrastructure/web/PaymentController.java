package com.financeai.payment.infrastructure.web;

import com.financeai.payment.application.PaymentService;
import com.financeai.payment.application.dto.*;
import com.financeai.payment.domain.PaymentStatus;
import lombok.RequiredArgsConstructor;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/payments")
@RequiredArgsConstructor
public class PaymentController {

    private final PaymentService service;

    @GetMapping
    public PageResponse<PaymentResponse> list(@RequestParam(required = false) PaymentStatus status,
                                              @RequestParam(defaultValue = "0") int page,
                                              @RequestParam(defaultValue = "20") int size) {
        return service.list(status, page, size);
    }

    // declared before /{id} for readability; Spring prefers the literal match anyway
    @GetMapping("/stats")
    public PaymentStats stats() {
        return service.stats();
    }

    @GetMapping("/{id}")
    public PaymentResponse get(@PathVariable Long id) {
        return service.get(id);
    }

    @PostMapping("/{id}/retry")
    public PaymentResponse retry(@PathVariable Long id, Authentication auth) {
        return service.retry(id, (String) auth.getPrincipal());
    }
}
