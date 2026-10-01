package com.financeai.invoice.infrastructure.ai;

import org.junit.jupiter.api.Test;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.mock.http.client.MockClientHttpRequest;
import org.springframework.mock.http.client.MockClientHttpResponse;
import org.springframework.web.client.RestClient;

import java.io.IOException;
import java.util.ArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.*;

class ExtractionClientTest {

    private static final String JSON = "{\"vendor_name\":\"Acme\",\"invoice_number\":\"X1\",\"total_amount\":\"12.50\"}";

    private static ExtractionClient client(CountDownLatch gate, AtomicReference<HttpHeaders> seenHeaders) {
        RestClient rc = RestClient.builder().baseUrl("http://ai.test").requestFactory((uri, method) ->
                new MockClientHttpRequest(method, uri) {
                    @Override
                    protected org.springframework.http.client.ClientHttpResponse executeInternal() throws IOException {
                        seenHeaders.set(getHeaders());
                        try {
                            if (gate != null) gate.await(10, TimeUnit.SECONDS);
                        } catch (InterruptedException e) {
                            Thread.currentThread().interrupt();
                        }
                        var res = new MockClientHttpResponse(JSON.getBytes(), HttpStatus.OK);
                        res.getHeaders().setContentType(MediaType.APPLICATION_JSON);
                        return res;
                    }
                }).build();
        return new ExtractionClient(rc, "tok-123");
    }

    @Test
    void sendsInternalTokenAndParsesResponse() {
        var headers = new AtomicReference<HttpHeaders>();
        var out = client(null, headers).extract("text/plain", new ByteArrayResource("x".getBytes()));
        assertEquals("tok-123", headers.get().getFirst("X-Internal-Token"));
        assertEquals("Acme", out.vendorName());
        assertEquals("12.50", out.totalAmount().toPlainString());
    }

    @Test
    void failureYieldsNull() {
        RestClient rc = RestClient.builder().baseUrl("http://ai.test").requestFactory((uri, method) -> {
            throw new IOException("connection refused");
        }).build();
        assertNull(new ExtractionClient(rc, "t").extract("text/plain", new ByteArrayResource(new byte[]{1})));
    }

    @Test
    void bulkheadShedsLoadBeyondFourConcurrentExtractions() throws Exception {
        var gate = new CountDownLatch(1);
        var c = client(gate, new AtomicReference<>());
        var pool = Executors.newFixedThreadPool(5);
        try {
            var running = new ArrayList<Future<?>>();
            for (int i = 0; i < ExtractionClient.MAX_CONCURRENT; i++) {
                running.add(pool.submit(() -> c.extract("text/plain", new ByteArrayResource(new byte[]{1}))));
            }
            Thread.sleep(300); // let the four calls take their permits and block in the gate
            long t0 = System.nanoTime();
            var fifth = c.extract("text/plain", new ByteArrayResource(new byte[]{1}));
            assertNull(fifth, "fifth concurrent extraction must fall back instead of waiting");
            assertTrue(TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - t0) < 3000);
            gate.countDown();
            for (var f : running) assertNotNull(f.get(10, TimeUnit.SECONDS));
        } finally {
            gate.countDown();
            pool.shutdownNow();
        }
    }
}
