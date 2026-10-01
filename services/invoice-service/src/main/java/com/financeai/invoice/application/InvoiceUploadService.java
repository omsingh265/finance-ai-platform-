package com.financeai.invoice.application;

import com.financeai.invoice.application.dto.InvoiceResponse;
import com.financeai.invoice.infrastructure.ai.ExtractionClient;
import com.financeai.invoice.infrastructure.storage.DocumentStorage;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.core.io.AbstractResource;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.io.InputStream;
import java.time.LocalDate;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

/**
 * Upload flow: validate -> MinIO -> ai-service extraction -> create invoice.
 * Deliberately not @Transactional so no DB transaction is held open during the slow HTTP call.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class InvoiceUploadService {

    private static final Map<String, String> TYPE_BY_EXTENSION = Map.of(
            "txt", "text/plain", "pdf", "application/pdf", "png", "image/png",
            "jpg", "image/jpeg", "jpeg", "image/jpeg");

    private final InvoiceService invoiceService;
    private final DocumentStorage storage;
    private final ExtractionClient extractionClient;

    public InvoiceResponse upload(MultipartFile file, Long vendorId, String actor) {
        if (file == null || file.isEmpty()) throw new InvalidRequestException("File is empty");
        var fileName = sanitize(file.getOriginalFilename());
        var contentType = resolveContentType(fileName, file.getContentType());
        requireMatchingContent(file, contentType);

        var now = LocalDate.now();
        var key = "%d/%02d/%s-%s".formatted(now.getYear(), now.getMonthValue(), UUID.randomUUID(), fileName);
        try (InputStream in = file.getInputStream()) {
            storage.put(key, in, file.getSize(), contentType);
        } catch (IOException e) {
            throw new InvalidRequestException("Could not read uploaded file");
        }

        try {
            var extracted = extractionClient.extract(contentType, resourceOf(file, fileName));
            return invoiceService.createFromUpload(extracted,
                    new InvoiceService.StoredDocument(key, fileName, contentType), vendorId, actor);
        } catch (RuntimeException e) {
            // no invoice row will reference this object, so don't leave it behind
            storage.deleteQuietly(key);
            throw e;
        }
    }

    /** Magic-byte check: the bytes must be what the filename / content-type claims. */
    private static void requireMatchingContent(MultipartFile file, String declaredType) {
        byte[] head;
        try (InputStream in = file.getInputStream()) {
            head = in.readNBytes(FileSniffer.HEAD_BYTES);
        } catch (IOException e) {
            throw new InvalidRequestException("Could not read uploaded file");
        }
        var actual = FileSniffer.sniff(head);
        if (!declaredType.equals(actual)) {
            throw new InvalidRequestException("File content does not match its type (" + declaredType + ")");
        }
    }

    /** Streams the multipart file again (it is backed by memory or a temp file) under the sanitized name. */
    private static AbstractResource resourceOf(MultipartFile file, String fileName) {
        return new AbstractResource() {
            @Override public String getDescription() { return "upload " + fileName; }
            @Override public InputStream getInputStream() throws IOException { return file.getInputStream(); }
            @Override public String getFilename() { return fileName; }
            @Override public long contentLength() { return file.getSize(); }
        };
    }

    /** Browsers often send application/octet-stream, so the extension is the fallback. */
    static String resolveContentType(String fileName, String declared) {
        var d = declared == null ? "" : declared.toLowerCase(Locale.ROOT).split(";")[0].trim();
        if (d.equals("application/pdf") || d.equals("image/png") || d.equals("image/jpeg") || d.equals("text/plain")) {
            return d;
        }
        var dot = fileName.lastIndexOf('.');
        var ext = dot < 0 ? "" : fileName.substring(dot + 1).toLowerCase(Locale.ROOT);
        var byExt = TYPE_BY_EXTENSION.get(ext);
        if (byExt == null) {
            throw new InvalidRequestException("Unsupported file type (allowed: pdf, png, jpeg, txt)");
        }
        return byExt;
    }

    static String sanitize(String name) {
        if (name == null || name.isBlank()) return "upload";
        var base = name.substring(Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1);
        var clean = base.replaceAll("[^A-Za-z0-9._-]", "_");
        return clean.length() > 100 ? clean.substring(clean.length() - 100) : clean;
    }
}
