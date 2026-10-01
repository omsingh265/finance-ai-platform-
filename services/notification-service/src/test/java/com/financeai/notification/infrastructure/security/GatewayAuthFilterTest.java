package com.financeai.notification.infrastructure.security;

import jakarta.servlet.FilterChain;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.context.SecurityContextHolder;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

class GatewayAuthFilterTest {

    private final GatewayAuthFilter filter = new GatewayAuthFilter("s3cret-token");
    private final FilterChain chain = mock(FilterChain.class);

    @AfterEach
    void clear() {
        SecurityContextHolder.clearContext();
    }

    private MockHttpServletRequest request(String token) {
        var req = new MockHttpServletRequest();
        req.addHeader("X-User-Id", "1");
        req.addHeader("X-User-Email", "admin@financeai.com");
        req.addHeader("X-User-Role", "ADMIN");
        if (token != null) req.addHeader("X-Internal-Token", token);
        return req;
    }

    @Test
    void missingTokenStaysUnauthenticated() throws Exception {
        var req = request(null);
        filter.doFilter(req, new MockHttpServletResponse(), chain);
        assertNull(SecurityContextHolder.getContext().getAuthentication());
        verify(chain).doFilter(eq(req), any());
    }

    @Test
    void wrongTokenStaysUnauthenticated() throws Exception {
        filter.doFilter(request("wrong"), new MockHttpServletResponse(), chain);
        assertNull(SecurityContextHolder.getContext().getAuthentication());
    }

    @Test
    void correctTokenAuthenticatesWithRolePrefix() throws Exception {
        filter.doFilter(request("s3cret-token"), new MockHttpServletResponse(), chain);
        var auth = SecurityContextHolder.getContext().getAuthentication();
        assertNotNull(auth);
        assertEquals("admin@financeai.com", auth.getName());
        assertEquals("ROLE_ADMIN", auth.getAuthorities().iterator().next().getAuthority());
        assertEquals("1", auth.getDetails());
    }

    @Test
    void blankConfiguredTokenNeverTrustsHeaders() throws Exception {
        new GatewayAuthFilter("").doFilter(request(""), new MockHttpServletResponse(), chain);
        assertNull(SecurityContextHolder.getContext().getAuthentication());
    }

    @Test
    void tokenWithoutUserHeadersIsNotAuthenticated() throws Exception {
        var req = new MockHttpServletRequest();
        req.addHeader("X-Internal-Token", "s3cret-token");
        filter.doFilter(req, new MockHttpServletResponse(), chain);
        assertNull(SecurityContextHolder.getContext().getAuthentication());
    }
}
