package com.financeai.auth.security;

import com.financeai.auth.domain.User;
import com.financeai.auth.infrastructure.security.JwtService;
import io.jsonwebtoken.Claims;
import io.jsonwebtoken.JwtException;
import org.junit.jupiter.api.Test;

import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class JwtServiceTest {

    private static final String SECRET = "0123456789abcdef0123456789abcdef-test-secret";
    private final JwtService jwt = new JwtService(SECRET, 60_000, 600_000);

    private User user() {
        User u = new User();
        u.setEmail("a@b.com");
        return u;
    }

    @Test
    void accessTokenHasTypAccessAndRole() {
        Claims c = jwt.parseClaims(jwt.generateAccessToken(user(), Map.of("userId", 1L, "role", "ADMIN")));
        assertEquals("access", c.get("typ"));
        assertTrue(jwt.isAccessToken(c));
        assertFalse(jwt.isRefreshToken(c));
    }

    @Test
    void accessTokenWithoutRoleIsRejected() {
        Claims c = jwt.parseClaims(jwt.generateAccessToken(user(), Map.of("userId", 1L)));
        assertFalse(jwt.isAccessToken(c));
    }

    @Test
    void refreshTokenHasTypRefreshAndUniqueJtiAndIsNotAnAccessToken() {
        Claims a = jwt.parseClaims(jwt.generateRefreshToken(user()));
        Claims b = jwt.parseClaims(jwt.generateRefreshToken(user()));
        assertEquals("refresh", a.get("typ"));
        assertTrue(jwt.isRefreshToken(a));
        assertFalse(jwt.isAccessToken(a));
        assertNotNull(a.getId());
        assertNotEquals(a.getId(), b.getId());
    }

    @Test
    void tamperedTokenIsRejected() {
        String token = jwt.generateAccessToken(user(), Map.of("role", "EMPLOYEE"));
        String tampered = token.substring(0, token.length() - 3) + (token.endsWith("AAA") ? "BBB" : "AAA");
        assertThrows(JwtException.class, () -> jwt.parseClaims(tampered));
    }

    @Test
    void tokenSignedWithOtherKeyIsRejected() {
        JwtService other = new JwtService("another-secret-another-secret-another-secret", 60_000, 60_000);
        assertThrows(JwtException.class, () -> jwt.parseClaims(other.generateRefreshToken(user())));
    }

    @Test
    void expiredTokenIsRejected() {
        JwtService shortLived = new JwtService(SECRET, -1000, -1000);
        assertThrows(JwtException.class, () -> jwt.parseClaims(shortLived.generateRefreshToken(user())));
    }

    @Test
    void malformedTokenThrows() {
        assertThrows(JwtException.class, () -> jwt.parseClaims("not-a-jwt"));
        assertThrows(IllegalArgumentException.class, () -> jwt.parseClaims(""));
    }

    @Test
    void shortSecretFailsFast() {
        assertThrows(IllegalStateException.class, () -> new JwtService("short", 1, 1));
    }
}
