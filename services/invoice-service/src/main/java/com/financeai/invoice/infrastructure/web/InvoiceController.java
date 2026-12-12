package com.financeai.invoice.infrastructure.web;

import com.financeai.invoice.application.InvoiceService;
import com.financeai.invoice.application.InvoiceUploadService;
import com.financeai.invoice.application.dto.*;
import com.financeai.invoice.domain.InvoiceStatus;
import com.financeai.invoice.infrastructure.storage.DocumentStorage;
import jakarta.persistence.EntityNotFoundException;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.core.io.InputStreamResource;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.io.InputStream;
import java.util.List;

@RestController
@RequestMapping("/invoices")
@RequiredArgsConstructor
public class InvoiceController {

    private final InvoiceService invoiceService;
    private final InvoiceUploadService uploadService;
    private final DocumentStorage storage;

    @GetMapping
    public PageResponse<InvoiceResponse> list(
            @RequestParam(required = false) InvoiceStatus status,
            @RequestParam(required = false) Long vendorId,
            @RequestParam(required = false) String riskLevel,
            @RequestParam(required = false) String search,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size) {
        return invoiceService.list(status, vendorId, riskLevel, search, page, size);
    }

    @GetMapping("/stats")
    public InvoiceStats stats() {
        return invoiceService.stats();
    }

    @GetMapping("/stats/trend")
    public List<InvoiceTrendPoint> trend(@RequestParam(defaultValue = "6") int months) {
        return invoiceService.trend(months);
    }

    @GetMapping("/{id}")
    public InvoiceResponse get(@PathVariable Long id) {
        return invoiceService.get(id);
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public InvoiceResponse create(@Valid @RequestBody CreateInvoiceRequest request, Authentication auth) {
        return invoiceService.create(request, auth.getName());
    }

    @PostMapping(value = "/upload", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @ResponseStatus(HttpStatus.CREATED)
    public InvoiceResponse upload(@RequestPart("file") MultipartFile file,
                                  @RequestParam(required = false) Long vendorId,
                                  Authentication auth) {
        return uploadService.upload(file, vendorId, auth.getName());
    }

    @PostMapping("/{id}/approve")
    public InvoiceResponse approve(@PathVariable Long id, Authentication auth) {
        return invoiceService.approve(id, auth.getName(), roleOf(auth));
    }

    @PostMapping("/{id}/reject")
    public InvoiceResponse reject(@PathVariable Long id, @Valid @RequestBody RejectInvoiceRequest request,
                                  Authentication auth) {
        return invoiceService.reject(id, auth.getName(), request.reason());
    }

    @GetMapping("/{id}/document")
    public ResponseEntity<InputStreamResource> document(@PathVariable Long id) {
        var invoice = invoiceService.get(id);
        if (invoice.documentKey() == null) throw new EntityNotFoundException("Invoice " + id + " has no document");
        InputStream stream = storage.get(invoice.documentKey());
        if (stream == null) throw new EntityNotFoundException("Document not found in storage");

        var key = invoice.documentKey();
        var fileName = key.substring(key.lastIndexOf('/') + 1);
        fileName = fileName.length() > 37 ? fileName.substring(37) : fileName; // strip "<uuid>-"
        return ResponseEntity.ok()
                .contentType(mediaTypeFor(fileName))
                .header("X-Content-Type-Options", "nosniff")
                .header(HttpHeaders.CONTENT_DISPOSITION,
                        ContentDisposition.inline().filename(fileName).build().toString())
                .body(new InputStreamResource(stream));
    }

    private static MediaType mediaTypeFor(String fileName) {
        var n = fileName.toLowerCase();
        if (n.endsWith(".pdf")) return MediaType.APPLICATION_PDF;
        if (n.endsWith(".png")) return MediaType.IMAGE_PNG;
        if (n.endsWith(".jpg") || n.endsWith(".jpeg")) return MediaType.IMAGE_JPEG;
        return MediaType.TEXT_PLAIN;
    }

    private static String roleOf(Authentication auth) {
        return auth.getAuthorities().stream().findFirst()
                .map(a -> a.getAuthority().replaceFirst("^ROLE_", "")).orElse("");
    }
}
