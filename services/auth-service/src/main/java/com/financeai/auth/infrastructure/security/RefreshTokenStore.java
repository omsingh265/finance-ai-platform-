package com.financeai.auth.infrastructure.security;

import org.springframework.data.redis.core.Cursor;
import org.springframework.data.redis.core.ScanOptions;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;

/**
 * Allow-list of live refresh tokens: one Redis key per token, {@code refresh:{email}:{jti}}.
 * One key per token lets a user be logged in on several devices at once.
 */
@Component
public class RefreshTokenStore {

    private final StringRedisTemplate redis;

    public RefreshTokenStore(StringRedisTemplate redis) {
        this.redis = redis;
    }

    public void save(String email, String jti, Duration ttl) {
        redis.opsForValue().set(key(email, jti), "1", ttl);
    }

    /** Atomically removes the token; true only for the single caller that actually removed it. */
    public boolean consume(String email, String jti) {
        return Boolean.TRUE.equals(redis.delete(key(email, jti)));
    }

    /** Deletes every refresh token of the user (SCAN, never KEYS). */
    public void revokeAll(String email) {
        List<String> keys = new ArrayList<>();
        ScanOptions options = ScanOptions.scanOptions().match(pattern(email)).count(200).build();
        try (Cursor<String> cursor = redis.scan(options)) {
            cursor.forEachRemaining(keys::add);
        }
        if (!keys.isEmpty()) {
            redis.delete(keys);
        }
    }

    static String key(String email, String jti) {
        return "refresh:" + email + ":" + jti;
    }

    static String pattern(String email) {
        // escape glob metacharacters so an unusual address cannot match other users' keys
        return "refresh:" + email.replaceAll("([\\\\*?\\[\\]])", "\\\\$1") + ":*";
    }
}
