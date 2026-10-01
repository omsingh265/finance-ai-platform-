package com.financeai.auth.application;

import com.financeai.auth.application.dto.AuthResponse;
import com.financeai.auth.application.dto.LoginRequest;
import com.financeai.auth.application.dto.RefreshRequest;
import com.financeai.auth.domain.Role;
import com.financeai.auth.domain.User;
import com.financeai.auth.infrastructure.persistence.UserRepository;
import com.financeai.auth.infrastructure.security.JwtService;
import com.financeai.auth.infrastructure.security.RefreshTokenStore;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.authentication.BadCredentialsException;

import java.time.Duration;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

class AuthServiceRefreshTest {

    private final JwtService jwt = new JwtService("0123456789abcdef0123456789abcdef-test-secret", 60_000, 600_000);
    private final RefreshTokenStore store = mock(RefreshTokenStore.class);
    private final UserRepository users = mock(UserRepository.class);
    private final LoginAttemptService attempts = mock(LoginAttemptService.class);
    private final AuthenticationManager authManager = mock(AuthenticationManager.class);
    private AuthService service;
    private User user;

    @BeforeEach
    void setUp() {
        service = new AuthService(authManager, users, jwt, store, attempts, 60_000, 600_000);
        user = new User();
        user.setId(7L);
        user.setEmail("a@b.com");
        user.getRoles().add(new Role("ADMIN"));
        when(users.findByEmail("a@b.com")).thenReturn(Optional.of(user));
    }

    private AuthResponse login() {
        return service.login(new LoginRequest("a@b.com", "pw"));
    }

    @Test
    void loginStoresRefreshJtiWithTtl() {
        AuthResponse r = login();
        String jti = jwt.parseClaims(r.refreshToken()).getId();
        verify(store).save("a@b.com", jti, Duration.ofMillis(600_000));
        assertEquals("ADMIN", r.user().role());
    }

    @Test
    void loginFailureIsGenericAndCounted() {
        when(authManager.authenticate(any())).thenThrow(new org.springframework.security.authentication.DisabledException("x"));
        BadCredentialsException e = assertThrows(BadCredentialsException.class, this::login);
        assertEquals("Invalid credentials", e.getMessage());
        verify(attempts).recordFailure("a@b.com");
    }

    @Test
    void lockedAccountIsRejectedBeforeAuthenticating() {
        doThrow(new TooManyAttemptsException()).when(attempts).assertNotLocked("a@b.com");
        assertThrows(TooManyAttemptsException.class, this::login);
        verifyNoInteractions(authManager);
    }

    @Test
    void refreshRotatesToken() {
        String refresh = login().refreshToken();
        String oldJti = jwt.parseClaims(refresh).getId();
        when(store.consume("a@b.com", oldJti)).thenReturn(true);

        AuthResponse r = service.refresh(new RefreshRequest(refresh));

        assertNotEquals(refresh, r.refreshToken());
        verify(store).consume("a@b.com", oldJti);
        verify(store, never()).revokeAll(anyString());
        verify(store).save(eq("a@b.com"), eq(jwt.parseClaims(r.refreshToken()).getId()), any());
    }

    @Test
    void reuseOfRotatedTokenRevokesAllSessions() {
        String refresh = login().refreshToken();
        when(store.consume(eq("a@b.com"), anyString())).thenReturn(false);

        assertThrows(BadCredentialsException.class, () -> service.refresh(new RefreshRequest(refresh)));
        verify(store).revokeAll("a@b.com");
    }

    @Test
    void accessTokenCannotBeUsedAsRefreshToken() {
        String access = login().accessToken();
        assertThrows(BadCredentialsException.class, () -> service.refresh(new RefreshRequest(access)));
        verify(store, never()).consume(anyString(), anyString());
    }

    @Test
    void malformedRefreshTokenIsAuthFailureNotServerError() {
        assertThrows(BadCredentialsException.class, () -> service.refresh(new RefreshRequest("garbage")));
        verifyNoInteractions(store);
    }

    @Test
    void disabledUserCannotRefreshAndIsRevoked() {
        String refresh = login().refreshToken();
        when(store.consume(eq("a@b.com"), anyString())).thenReturn(true);
        user.setEnabled(false);
        assertThrows(BadCredentialsException.class, () -> service.refresh(new RefreshRequest(refresh)));
        verify(store).revokeAll("a@b.com");
    }

    @Test
    void logoutWithTokenDeletesOnlyThatJti() {
        String refresh = login().refreshToken();
        service.logout("a@b.com", refresh);
        verify(store).consume("a@b.com", jwt.parseClaims(refresh).getId());
        verify(store, never()).revokeAll(anyString());
    }

    @Test
    void logoutWithoutOrWithInvalidTokenRevokesAll() {
        service.logout("a@b.com", null);
        service.logout("a@b.com", "garbage");
        service.logout("a@b.com", login().accessToken()); // wrong typ
        verify(store, times(3)).revokeAll("a@b.com");
    }

    @Test
    void logoutWithSomeoneElsesTokenRevokesOwnSessionsOnly() {
        String refresh = login().refreshToken();
        service.logout("other@b.com", refresh);
        verify(store).revokeAll("other@b.com");
        verify(store, never()).consume(eq("other@b.com"), anyString());
    }
}
