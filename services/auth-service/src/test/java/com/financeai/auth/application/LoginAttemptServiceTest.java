package com.financeai.auth.application;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;

import java.time.Duration;

import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.*;

@SuppressWarnings("unchecked")
class LoginAttemptServiceTest {

    private final StringRedisTemplate redis = mock(StringRedisTemplate.class);
    private final ValueOperations<String, String> ops = mock(ValueOperations.class);
    private final LoginAttemptService service =
        new LoginAttemptService(redis, 5, Duration.ofMinutes(10), Duration.ofMinutes(10));

    @BeforeEach
    void setUp() {
        when(redis.opsForValue()).thenReturn(ops);
    }

    @Test
    void firstFailureStartsWindow() {
        when(ops.increment("login:fail:a@b.com")).thenReturn(1L);
        service.recordFailure("A@B.com");
        verify(redis).expire("login:fail:a@b.com", Duration.ofMinutes(10));
        verify(ops, never()).set(anyString(), anyString(), any(Duration.class));
    }

    @Test
    void fifthFailureLocksAccount() {
        when(ops.increment("login:fail:a@b.com")).thenReturn(5L);
        service.recordFailure("a@b.com");
        verify(ops).set("login:lock:a@b.com", "1", Duration.ofMinutes(10));
    }

    @Test
    void fourthFailureDoesNotLock() {
        when(ops.increment("login:fail:a@b.com")).thenReturn(4L);
        service.recordFailure("a@b.com");
        verify(ops, never()).set(anyString(), anyString(), any(Duration.class));
    }

    @Test
    void lockedAccountThrows() {
        when(redis.hasKey("login:lock:a@b.com")).thenReturn(true);
        assertThrows(TooManyAttemptsException.class, () -> service.assertNotLocked("a@b.com"));
    }

    @Test
    void notLockedPasses() {
        when(redis.hasKey("login:lock:a@b.com")).thenReturn(false);
        service.assertNotLocked("a@b.com");
    }

    @Test
    void successClearsCounter() {
        service.recordSuccess("a@b.com");
        verify(redis).delete("login:fail:a@b.com");
    }
}
