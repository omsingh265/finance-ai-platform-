package com.financeai.invoice.application;

import com.financeai.invoice.infrastructure.ai.ExtractionClient;
import com.financeai.invoice.infrastructure.storage.DocumentStorage;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockMultipartFile;

import java.nio.charset.StandardCharsets;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class InvoiceUploadServiceTest {

    InvoiceService invoices = mock(InvoiceService.class);
    DocumentStorage storage = mock(DocumentStorage.class);
    ExtractionClient extraction = mock(ExtractionClient.class);
    InvoiceUploadService service;

    @BeforeEach
    void setUp() {
        service = new InvoiceUploadService(invoices, storage, extraction);
    }

    private MockMultipartFile text(String name, String type, byte[] bytes) {
        return new MockMultipartFile("file", name, type, bytes);
    }

    @Test
    void contentThatDoesNotMatchItsTypeIsRejectedBeforeStorage() {
        var fakePdf = text("evil.pdf", "application/pdf", "just text, not a pdf".getBytes(StandardCharsets.UTF_8));
        assertThrows(InvalidRequestException.class, () -> service.upload(fakePdf, null, "u"));
        var fakeTxt = text("evil.txt", "text/plain", new byte[]{'M', 'Z', 0, 0});
        assertThrows(InvalidRequestException.class, () -> service.upload(fakeTxt, null, "u"));
        verifyNoInteractions(storage, extraction);
    }

    @Test
    void unsupportedTypeAndEmptyFileAreRejected() {
        assertThrows(InvalidRequestException.class,
                () -> service.upload(text("a.exe", "application/octet-stream", new byte[]{1}), null, "u"));
        assertThrows(InvalidRequestException.class,
                () -> service.upload(text("a.txt", "text/plain", new byte[0]), null, "u"));
    }

    @Test
    void validTextFileIsStreamedStoredExtractedAndSaved() {
        var bytes = "Invoice INV-1\nTotal 10.00".getBytes(StandardCharsets.UTF_8);
        service.upload(text("inv 1.txt", "text/plain", bytes), 5L, "u");
        verify(storage).put(matches("\\d{4}/\\d{2}/[0-9a-f-]{36}-inv_1\\.txt"), any(), eq((long) bytes.length), eq("text/plain"));
        verify(extraction).extract(eq("text/plain"), any());
        verify(invoices).createFromUpload(any(), any(), eq(5L), eq("u"));
    }

    @Test
    void uploadedObjectIsDeletedWhenPersistingFails() {
        when(invoices.createFromUpload(any(), any(), any(), any())).thenThrow(new RuntimeException("db down"));
        var file = text("a.txt", "text/plain", "hello".getBytes(StandardCharsets.UTF_8));
        assertThrows(RuntimeException.class, () -> service.upload(file, null, "u"));
        verify(storage).deleteQuietly(startsWith("20"));
    }

    @Test
    void octetStreamFallsBackToExtension() {
        assertEquals("application/pdf", InvoiceUploadService.resolveContentType("a.PDF", "application/octet-stream"));
        assertThrows(InvalidRequestException.class, () -> InvoiceUploadService.resolveContentType("a.exe", null));
    }
}
