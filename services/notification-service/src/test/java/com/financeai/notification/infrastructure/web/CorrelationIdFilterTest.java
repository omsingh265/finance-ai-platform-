package com.financeai.notification.infrastructure.web;

import org.junit.jupiter.api.Test;
import org.slf4j.MDC;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.*;

class CorrelationIdFilterTest {

    private final CorrelationIdFilter filter = new CorrelationIdFilter();

    private String run(String incoming, AtomicReference<String> mdcSeen) throws Exception {
        var req = new MockHttpServletRequest();
        if (incoming != null) req.addHeader("X-Correlation-Id", incoming);
        var res = new MockHttpServletResponse();
        filter.doFilter(req, res, new MockFilterChain() {
            @Override
            public void doFilter(jakarta.servlet.ServletRequest rq, jakarta.servlet.ServletResponse rs) {
                mdcSeen.set(MDC.get("correlationId"));
            }
        });
        return res.getHeader("X-Correlation-Id");
    }

    @Test
    void reusesSafeIncomingIdAndClearsMdc() throws Exception {
        var seen = new AtomicReference<String>();
        assertEquals("abc-123", run("abc-123", seen));
        assertEquals("abc-123", seen.get());
        assertNull(MDC.get("correlationId"));
    }

    @Test
    void generatesIdWhenMissingOrUnsafe() throws Exception {
        var seen = new AtomicReference<String>();
        var generated = run(null, seen);
        assertNotNull(generated);
        assertEquals(generated, seen.get());
        assertTrue(run("bad id with spaces", new AtomicReference<>()).matches("[0-9a-f-]{36}"));
    }
}
