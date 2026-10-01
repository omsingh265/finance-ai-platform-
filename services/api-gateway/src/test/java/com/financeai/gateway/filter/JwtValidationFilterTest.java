package com.financeai.gateway.filter;

import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import org.junit.jupiter.api.Test;
import org.springframework.cloud.gateway.filter.GatewayFilterChain;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.mock.http.server.reactive.MockServerHttpRequest;
import org.springframework.mock.web.server.MockServerWebExchange;
import org.springframework.web.server.ServerWebExchange;
import reactor.core.publisher.Mono;

import javax.crypto.SecretKey;
import java.nio.charset.StandardCharsets;
import java.util.Date;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.*;

class JwtValidationFilterTest {

    private static final String SECRET = "0123456789abcdef0123456789abcdef-test-secret";
    private static final String INTERNAL = "internal-token-value";
    private final SecretKey key = Keys.hmacShaKeyFor(SECRET.getBytes(StandardCharsets.UTF_8));
    private final JwtValidationFilter filter = new JwtValidationFilter(SECRET, INTERNAL);

    private final AtomicReference<ServerWebExchange> forwarded = new AtomicReference<>();
    private final GatewayFilterChain chain = ex -> {
        forwarded.set(ex);
        return Mono.empty();
    };

    private String token(String typ, String role, Object userId, long ttlMs) {
        var b = Jwts.builder().subject("u@x.com").claim("typ", typ)
            .expiration(new Date(System.currentTimeMillis() + ttlMs)).signWith(key);
        if (role != null) b.claim("role", role);
        if (userId != null) b.claim("userId", userId);
        if ("refresh".equals(typ)) b.id(UUID.randomUUID().toString());
        return b.compact();
    }

    private MockServerWebExchange exchange(String path, String bearer) {
        MockServerHttpRequest.BaseBuilder<?> req = MockServerHttpRequest.post(path)
            .header("X-User-Id", "999").header("X-User-Email", "evil@x.com")
            .header("X-User-Role", "ADMIN").header("X-Internal-Token", "forged");
        if (bearer != null) req.header(HttpHeaders.AUTHORIZATION, "Bearer " + bearer);
        return MockServerWebExchange.from(req.build());
    }

    private void assertUnauthorized(MockServerWebExchange ex) {
        filter.filter(ex, chain).block();
        assertEquals(HttpStatus.UNAUTHORIZED, ex.getResponse().getStatusCode());
        assertNull(forwarded.get(), "request must not be forwarded");
    }

    @Test
    void validAccessTokenSetsTrustedHeadersAndOverwritesForgedOnes() {
        filter.filter(exchange("/api/vendors", token("access", "FINANCE_MANAGER", 5L, 60_000)), chain).block();
        HttpHeaders h = forwarded.get().getRequest().getHeaders();
        assertEquals("5", h.getFirst("X-User-Id"));
        assertEquals("u@x.com", h.getFirst("X-User-Email"));
        assertEquals("FINANCE_MANAGER", h.getFirst("X-User-Role"));
        assertEquals(INTERNAL, h.getFirst("X-Internal-Token"));
        assertEquals(1, h.get("X-User-Role").size());
    }

    @Test
    void refreshTokenIsRejectedAsBearer() {
        assertUnauthorized(exchange("/api/vendors", token("refresh", "ADMIN", 1, 60_000)));
    }

    @Test
    void missingOrUnknownTypIsRejected() {
        assertUnauthorized(exchange("/api/vendors", token(null, "ADMIN", 1, 60_000)));
        assertUnauthorized(exchange("/api/vendors", token("other", "ADMIN", 1, 60_000)));
    }

    @Test
    void missingRoleOrUserIdIsRejected() {
        assertUnauthorized(exchange("/api/vendors", token("access", null, 1, 60_000)));
        assertUnauthorized(exchange("/api/vendors", token("access", "ADMIN", null, 60_000)));
    }

    @Test
    void expiredTamperedAndMissingTokensAreRejected() {
        assertUnauthorized(exchange("/api/vendors", token("access", "ADMIN", 1, -60_000)));
        String t = token("access", "ADMIN", 1, 60_000);
        assertUnauthorized(exchange("/api/vendors", t.substring(0, t.length() - 2) + "xx"));
        assertUnauthorized(exchange("/api/vendors", "garbage"));
        assertUnauthorized(exchange("/api/vendors", null));
    }

    @Test
    void tokenSignedWithOtherKeyIsRejected() {
        SecretKey other = Keys.hmacShaKeyFor("another-secret-another-secret-another-secret".getBytes(StandardCharsets.UTF_8));
        String t = Jwts.builder().subject("u@x.com").claim("typ", "access").claim("role", "ADMIN").claim("userId", 1)
            .expiration(new Date(System.currentTimeMillis() + 60_000)).signWith(other).compact();
        assertUnauthorized(exchange("/api/vendors", t));
    }

    @Test
    void publicPathsStripForgedIdentityAndAddInternalToken() {
        filter.filter(exchange("/api/auth/login", null), chain).block();
        HttpHeaders h = forwarded.get().getRequest().getHeaders();
        assertNull(h.getFirst("X-User-Id"));
        assertNull(h.getFirst("X-User-Email"));
        assertNull(h.getFirst("X-User-Role"));
        assertEquals(INTERNAL, h.getFirst("X-Internal-Token"));
    }

    @Test
    void refreshPathIsPublicButLookalikePathsAreNot() {
        filter.filter(exchange("/api/auth/refresh", null), chain).block();
        assertNotNull(forwarded.get());
        forwarded.set(null);
        assertUnauthorized(exchange("/api/auth/login-evil", null));
    }

    @Test
    void weakSecretOrMissingInternalTokenFailFast() {
        assertThrows(IllegalStateException.class, () -> new JwtValidationFilter("short", INTERNAL));
        assertThrows(IllegalStateException.class, () -> new JwtValidationFilter(SECRET, " "));
    }
}
