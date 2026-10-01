package com.financeai.auth.application;

import com.financeai.auth.application.dto.AuthResponse;
import com.financeai.auth.application.dto.LoginRequest;
import com.financeai.auth.application.dto.RefreshRequest;
import com.financeai.auth.domain.User;
import com.financeai.auth.infrastructure.persistence.UserRepository;
import com.financeai.auth.infrastructure.security.JwtService;
import com.financeai.auth.infrastructure.security.RefreshTokenStore;
import io.jsonwebtoken.Claims;
import io.jsonwebtoken.JwtException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.AuthenticationException;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.util.Map;

@Service
public class AuthService {

    private final AuthenticationManager authenticationManager;
    private final UserRepository userRepository;
    private final JwtService jwtService;
    private final RefreshTokenStore refreshTokens;
    private final LoginAttemptService loginAttempts;
    private final long expiryMs;
    private final long refreshExpiryMs;

    public AuthService(AuthenticationManager authenticationManager,
                       UserRepository userRepository,
                       JwtService jwtService,
                       RefreshTokenStore refreshTokens,
                       LoginAttemptService loginAttempts,
                       @Value("${jwt.expiry-ms}") long expiryMs,
                       @Value("${jwt.refresh-expiry-ms}") long refreshExpiryMs) {
        this.authenticationManager = authenticationManager;
        this.userRepository = userRepository;
        this.jwtService = jwtService;
        this.refreshTokens = refreshTokens;
        this.loginAttempts = loginAttempts;
        this.expiryMs = expiryMs;
        this.refreshExpiryMs = refreshExpiryMs;
    }

    public AuthResponse login(LoginRequest request) {
        loginAttempts.assertNotLocked(request.email());
        try {
            authenticationManager.authenticate(
                new UsernamePasswordAuthenticationToken(request.email(), request.password()));
        } catch (AuthenticationException e) {
            loginAttempts.recordFailure(request.email());
            // same message whether the email is unknown, disabled or the password is wrong
            throw new BadCredentialsException("Invalid credentials");
        }
        loginAttempts.recordSuccess(request.email());

        User user = userRepository.findByEmail(request.email())
            .orElseThrow(() -> new BadCredentialsException("Invalid credentials"));
        return issueTokens(user);
    }

    public AuthResponse refresh(RefreshRequest request) {
        Claims claims;
        try {
            claims = jwtService.parseClaims(request.refreshToken());
        } catch (JwtException | IllegalArgumentException e) {
            throw new BadCredentialsException("Invalid refresh token");
        }
        if (!jwtService.isRefreshToken(claims)) {
            throw new BadCredentialsException("Invalid refresh token");
        }
        String email = claims.getSubject();

        // Single use: only the caller that actually deletes the key may proceed.
        if (!refreshTokens.consume(email, claims.getId())) {
            // Validly signed but not on the allow-list => already rotated or revoked => likely theft.
            refreshTokens.revokeAll(email);
            throw new BadCredentialsException("Invalid refresh token");
        }

        User user = userRepository.findByEmail(email).filter(User::isEnabled).orElse(null);
        if (user == null) {
            refreshTokens.revokeAll(email);
            throw new BadCredentialsException("Invalid refresh token");
        }
        return issueTokens(user);
    }

    /**
     * Revokes the presented refresh token, or every refresh token of the user when none
     * (or an unusable one) is presented.
     */
    public void logout(String email, String refreshToken) {
        if (refreshToken != null) {
            try {
                Claims claims = jwtService.parseClaims(refreshToken);
                if (jwtService.isRefreshToken(claims) && email.equals(claims.getSubject())) {
                    refreshTokens.consume(email, claims.getId());
                    return;
                }
            } catch (JwtException | IllegalArgumentException ignored) {
                // fall through: revoke everything
            }
        }
        refreshTokens.revokeAll(email);
    }

    private AuthResponse issueTokens(User user) {
        String role = user.getPrimaryRole();
        Map<String, Object> claims = Map.of("userId", user.getId(), "role", role);

        String accessToken = jwtService.generateAccessToken(user, claims);
        String refreshToken = jwtService.generateRefreshToken(user);
        String jti = jwtService.parseClaims(refreshToken).getId();
        refreshTokens.save(user.getEmail(), jti, Duration.ofMillis(refreshExpiryMs));

        return AuthResponse.of(accessToken, refreshToken, expiryMs / 1000,
            new AuthResponse.UserInfo(user.getId(), user.getEmail(), role));
    }
}
