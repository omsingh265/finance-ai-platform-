package com.financeai.auth.application;

import com.financeai.auth.application.dto.AuthResponse;
import com.financeai.auth.application.dto.LoginRequest;
import com.financeai.auth.application.dto.RefreshRequest;
import com.financeai.auth.domain.User;
import com.financeai.auth.infrastructure.persistence.UserRepository;
import com.financeai.auth.infrastructure.security.JwtService;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.util.Map;

@Service
@RequiredArgsConstructor
public class AuthService {

    private final AuthenticationManager authenticationManager;
    private final UserRepository userRepository;
    private final JwtService jwtService;
    private final StringRedisTemplate redis;

    @Value("${jwt.expiry-ms}")
    private long expiryMs;

    @Value("${jwt.refresh-expiry-ms}")
    private long refreshExpiryMs;

    public AuthResponse login(LoginRequest request) {
        authenticationManager.authenticate(
            new UsernamePasswordAuthenticationToken(request.email(), request.password()));

        User user = userRepository.findByEmail(request.email())
            .orElseThrow(() -> new UsernameNotFoundException(request.email()));

        String role = user.getPrimaryRole();
        Map<String, Object> claims = Map.of("userId", user.getId(), "role", role);

        String accessToken = jwtService.generateAccessToken(user, claims);
        String refreshToken = jwtService.generateRefreshToken(user);

        redis.opsForValue().set(
            refreshKey(user.getEmail()), refreshToken,
            Duration.ofMillis(refreshExpiryMs));

        return AuthResponse.of(accessToken, refreshToken, expiryMs / 1000,
            new AuthResponse.UserInfo(user.getId(), user.getEmail(), role));
    }

    public AuthResponse refresh(RefreshRequest request) {
        String token = request.refreshToken();
        String email = jwtService.extractUsername(token);

        String stored = redis.opsForValue().get(refreshKey(email));
        if (stored == null || !stored.equals(token) || jwtService.isTokenExpired(token)) {
            throw new IllegalArgumentException("Invalid or expired refresh token");
        }

        User user = userRepository.findByEmail(email)
            .orElseThrow(() -> new UsernameNotFoundException(email));

        String role = user.getPrimaryRole();
        Map<String, Object> claims = Map.of("userId", user.getId(), "role", role);
        String newAccessToken = jwtService.generateAccessToken(user, claims);
        String newRefreshToken = jwtService.generateRefreshToken(user);

        redis.opsForValue().set(
            refreshKey(email), newRefreshToken,
            Duration.ofMillis(refreshExpiryMs));

        return AuthResponse.of(newAccessToken, newRefreshToken, expiryMs / 1000,
            new AuthResponse.UserInfo(user.getId(), user.getEmail(), role));
    }

    public void logout(String email) {
        redis.delete(refreshKey(email));
    }

    private String refreshKey(String email) {
        return "refresh:" + email;
    }
}
