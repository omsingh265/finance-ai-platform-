package com.financeai.notification.infrastructure.security;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.List;

/**
 * Honours the X-User-* headers only when the request carries the shared internal token.
 * The gateway sets both after validating the JWT; anything else stays unauthenticated (401).
 */
public class GatewayAuthFilter extends OncePerRequestFilter {

    static final String TOKEN_HEADER = "X-Internal-Token";

    private final byte[] expectedToken;

    public GatewayAuthFilter(String internalToken) {
        this.expectedToken = internalToken == null ? new byte[0] : internalToken.getBytes(StandardCharsets.UTF_8);
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request,
                                    HttpServletResponse response,
                                    FilterChain chain) throws ServletException, IOException {
        var email = request.getHeader("X-User-Email");
        var role = request.getHeader("X-User-Role");

        if (email != null && !email.isBlank() && role != null && !role.isBlank() && tokenMatches(request)) {
            var auth = new UsernamePasswordAuthenticationToken(
                    email, null, List.of(new SimpleGrantedAuthority("ROLE_" + role)));
            auth.setDetails(request.getHeader("X-User-Id"));
            SecurityContextHolder.getContext().setAuthentication(auth);
        }
        chain.doFilter(request, response);
    }

    /** Constant-time compare; an unset/blank configured token never matches (fail closed). */
    private boolean tokenMatches(HttpServletRequest request) {
        var presented = request.getHeader(TOKEN_HEADER);
        if (presented == null || expectedToken.length == 0) return false;
        return MessageDigest.isEqual(expectedToken, presented.getBytes(StandardCharsets.UTF_8));
    }
}
