package com.financeai.auth.application;

import com.financeai.auth.infrastructure.security.RefreshTokenStore;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.core.Cursor;
import org.springframework.data.redis.core.ScanOptions;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;

import java.time.Duration;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.Mockito.*;

@SuppressWarnings("unchecked")
class RefreshTokenStoreTest {

    private final StringRedisTemplate redis = mock(StringRedisTemplate.class);
    private final RefreshTokenStore store = new RefreshTokenStore(redis);

    @Test
    void saveUsesPerTokenKeyWithTtl() {
        ValueOperations<String, String> ops = mock(ValueOperations.class);
        when(redis.opsForValue()).thenReturn(ops);
        store.save("a@b.com", "jti-1", Duration.ofDays(7));
        verify(ops).set("refresh:a@b.com:jti-1", "1", Duration.ofDays(7));
    }

    @Test
    void consumeIsTrueOnlyWhenKeyWasDeleted() {
        when(redis.delete("refresh:a@b.com:j1")).thenReturn(true);
        when(redis.delete("refresh:a@b.com:j2")).thenReturn(false);
        assertTrue(store.consume("a@b.com", "j1"));
        assertFalse(store.consume("a@b.com", "j2"));
    }

    @Test
    void revokeAllScansAndDeletesMatchingKeys() {
        Cursor<String> cursor = mock(Cursor.class);
        doAnswer(inv -> {
            java.util.function.Consumer<String> c = inv.getArgument(0);
            List.of("refresh:a@b.com:j1", "refresh:a@b.com:j2").forEach(c);
            return null;
        }).when(cursor).forEachRemaining(any());
        when(redis.scan(any(ScanOptions.class))).thenReturn(cursor);

        store.revokeAll("a@b.com");

        verify(redis).scan(argThat((ScanOptions o) -> "refresh:a@b.com:*".equals(o.getPattern())));
        verify(redis).delete(List.of("refresh:a@b.com:j1", "refresh:a@b.com:j2"));
        verify(redis, never()).keys(any());
    }

    @Test
    void revokeAllWithNoKeysDoesNotDelete() {
        Cursor<String> cursor = mock(Cursor.class);
        when(redis.scan(any(ScanOptions.class))).thenReturn(cursor);
        store.revokeAll("a@b.com");
        verify(redis, never()).delete(anyCollection());
    }

    @Test
    void globMetacharactersInEmailAreEscaped() {
        Cursor<String> cursor = mock(Cursor.class);
        when(redis.scan(any(ScanOptions.class))).thenReturn(cursor);
        store.revokeAll("a*@b.com");
        verify(redis).scan(argThat((ScanOptions o) -> "refresh:a\\*@b.com:*".equals(o.getPattern())));
    }
}
