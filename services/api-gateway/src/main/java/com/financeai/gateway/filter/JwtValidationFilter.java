package com.financeai.gateway.filter;

import io.jsonwebtoken.Claims;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.cloud.gateway.filter.GatewayFilterChain;
import org.springframework.cloud.gateway.filter.GlobalFilter;
import org.springframework.core.Ordered;
import org.springframework.core.io.buffer.DataBuffer;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ServerWebExchange;
import reactor.core.publisher.Mono;

import javax.crypto.SecretKey;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Set;

/**
 * The gateway is the only trust boundary: it removes every client-supplied identity header,
 * validates the bearer token and then sets the identity headers itself, plus the shared
 * internal token that downstream services require.
 */
@Component
public class JwtValidationFilter implements GlobalFilter, Ordered {

    static final String H_USER_ID = "X-User-Id";
    static final String H_USER_EMAIL = "X-User-Email";
    static final String H_USER_ROLE = "X-User-Role";
    static final String H_INTERNAL_TOKEN = "X-Internal-Token";
    static final Set<String> TRUSTED_HEADERS = Set.of(H_USER_ID, H_USER_EMAIL, H_USER_ROLE, H_INTERNAL_TOKEN);

    private static final List<String> PUBLIC_PATHS = List.of("/api/auth/login", "/api/auth/refresh");
    private static final byte[] UNAUTHORIZED_BODY = "{\"error\":\"unauthorized\"}".getBytes(StandardCharsets.UTF_8);

    private final SecretKey signingKey;
    private final String internalToken;

    public JwtValidationFilter(@Value("${jwt.secret}") String secret,
                               @Value("${security.internal-token}") String internalToken) {
        if (secret == null || secret.getBytes(StandardCharsets.UTF_8).length < 32) {
            throw new IllegalStateException("JWT_SECRET must be at least 32 bytes");
        }
        if (internalToken == null || internalToken.isBlank()) {
            throw new IllegalStateException("INTERNAL_TOKEN must be set");
        }
        this.signingKey = Keys.hmacShaKeyFor(secret.getBytes(StandardCharsets.UTF_8));
        this.internalToken = internalToken;
    }

    @Override
    public Mono<Void> filter(ServerWebExchange exchange, GatewayFilterChain chain) {
        String path = exchange.getRequest().getPath().value();

        if (PUBLIC_PATHS.contains(path)) {
            return chain.filter(withHeaders(exchange, null));
        }

        String authHeader = exchange.getRequest().getHeaders().getFirst(HttpHeaders.AUTHORIZATION);
        if (authHeader == null || !authHeader.startsWith("Bearer ")) {
            return unauthorized(exchange);
        }

        Claims claims;
        try {
            // verifyWith + parseSignedClaims also enforces signature, expiry and rejects unsigned tokens
            claims = Jwts.parser().verifyWith(signingKey).build()
                .parseSignedClaims(authHeader.substring(7)).getPayload();
        } catch (Exception e) {
            return unauthorized(exchange);
        }

        String email = claims.getSubject();
        Object role = claims.get("role");
        Object userId = claims.get("userId");
        // refresh tokens (typ=refresh) and tokens without a proper identity are never bearer credentials
        if (!"access".equals(claims.get("typ"))
            || email == null || email.isBlank()
            || !(role instanceof String r) || r.isBlank()
            || !(userId instanceof Number)) {
            return unauthorized(exchange);
        }

        return chain.filter(withHeaders(exchange, claims));
    }

    /** Drops all client-supplied trusted headers, then sets ours (identity only when authenticated). */
    private ServerWebExchange withHeaders(ServerWebExchange exchange, Claims claims) {
        return exchange.mutate()
            .request(req -> req.headers(h -> {
                TRUSTED_HEADERS.forEach(h::remove);
                h.set(H_INTERNAL_TOKEN, internalToken);
                if (claims != null) {
                    h.set(H_USER_ID, String.valueOf(((Number) claims.get("userId")).longValue()));
                    h.set(H_USER_EMAIL, claims.getSubject());
                    h.set(H_USER_ROLE, (String) claims.get("role"));
                }
            }))
            .build();
    }

    private Mono<Void> unauthorized(ServerWebExchange exchange) {
        exchange.getResponse().setStatusCode(HttpStatus.UNAUTHORIZED);
        exchange.getResponse().getHeaders().setContentType(MediaType.APPLICATION_JSON);
        DataBuffer buffer = exchange.getResponse().bufferFactory().wrap(UNAUTHORIZED_BODY);
        return exchange.getResponse().writeWith(Mono.just(buffer));
    }

    /** Must run before routing filters (incl. the rate limiter, which keys on X-User-Email). */
    @Override
    public int getOrder() {
        return -1;
    }
}
