package com.financeai.invoice.infrastructure.ai;

import com.fasterxml.jackson.databind.JsonNode;
import com.financeai.invoice.application.ExtractedInvoice;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.web.client.RestClient;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;

/**
 * Calls ai-service to extract invoice fields. Never throws: any failure (including an overloaded or
 * slow AI service) yields null and the invoice is stored as UNPARSED.
 * At most {@value #MAX_CONCURRENT} extractions run at once so an AI outage cannot hold every Tomcat thread.
 */
@Slf4j
@Component
public class ExtractionClient {

    static final int MAX_CONCURRENT = 4;
    private static final long PERMIT_WAIT_MS = 500;

    private final RestClient restClient;
    private final String internalToken;
    private final Semaphore bulkhead = new Semaphore(MAX_CONCURRENT);

    @Autowired
    public ExtractionClient(@Value("${ai.service-url:http://localhost:8010}") String baseUrl,
                            @Value("${security.internal-token}") String internalToken) {
        this(RestClient.builder().baseUrl(baseUrl).requestFactory(requestFactory()).build(), internalToken);
    }

    ExtractionClient(RestClient restClient, String internalToken) {
        this.restClient = restClient;
        this.internalToken = internalToken;
    }

    private static SimpleClientHttpRequestFactory requestFactory() {
        var factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(Duration.ofSeconds(3));
        factory.setReadTimeout(Duration.ofSeconds(15));
        return factory;
    }

    public ExtractedInvoice extract(String contentType, Resource content) {
        boolean acquired = false;
        try {
            acquired = bulkhead.tryAcquire(PERMIT_WAIT_MS, TimeUnit.MILLISECONDS);
            if (!acquired) {
                log.warn("Extraction skipped: {} extractions already in flight, falling back to UNPARSED", MAX_CONCURRENT);
                return null;
            }
            var body = new LinkedMultiValueMap<String, Object>();
            var headers = new HttpHeaders();
            headers.setContentType(MediaType.parseMediaType(contentType));
            body.add("file", new HttpEntity<>(content, headers));

            var json = restClient.post().uri("/ai/extract/invoice")
                    .header("X-Internal-Token", internalToken)
                    .contentType(MediaType.MULTIPART_FORM_DATA)
                    .body(body)
                    .retrieve()
                    .body(JsonNode.class);
            return json == null ? null : parse(json);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return null;
        } catch (Exception e) {
            log.warn("Invoice extraction failed, falling back to UNPARSED: {}", e.getMessage());
            return null;
        } finally {
            if (acquired) bulkhead.release();
        }
    }

    static ExtractedInvoice parse(JsonNode j) {
        var lines = new ArrayList<ExtractedInvoice.Line>();
        for (var l : j.path("line_items")) {
            lines.add(new ExtractedInvoice.Line(text(l, "description"), decimal(l, "quantity"),
                    decimal(l, "unit_price"), decimal(l, "total")));
        }
        return new ExtractedInvoice(text(j, "vendor_name"), text(j, "invoice_number"),
                date(j, "invoice_date"), date(j, "due_date"),
                decimal(j, "subtotal"), decimal(j, "tax_amount"), decimal(j, "total_amount"),
                text(j, "currency"), List.copyOf(lines),
                j.path("confidence").isNumber() ? j.get("confidence").asDouble() : null);
    }

    private static String text(JsonNode n, String f) {
        var v = n.get(f);
        return v == null || v.isNull() ? null : v.asText();
    }

    private static BigDecimal decimal(JsonNode n, String f) {
        var v = n.get(f);
        if (v == null || v.isNull()) return null;
        try {
            return new BigDecimal(v.asText().trim());
        } catch (NumberFormatException e) {
            return null;
        }
    }

    private static LocalDate date(JsonNode n, String f) {
        var s = text(n, f);
        if (s == null) return null;
        try {
            return LocalDate.parse(s.trim());
        } catch (Exception e) {
            return null;
        }
    }
}
