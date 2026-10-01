package com.financeai.auth.application;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.util.Locale;

/** Failed-login counter: max failures within the window locks the account for the lock duration. */
@Service
public class LoginAttemptService {

    private final StringRedisTemplate redis;
    private final int maxFailures;
    private final Duration window;
    private final Duration lockDuration;

    public LoginAttemptService(StringRedisTemplate redis,
                               @Value("${auth.lockout.max-failures:5}") int maxFailures,
                               @Value("${auth.lockout.window:10m}") Duration window,
                               @Value("${auth.lockout.duration:10m}") Duration lockDuration) {
        this.redis = redis;
        this.maxFailures = maxFailures;
        this.window = window;
        this.lockDuration = lockDuration;
    }

    public void assertNotLocked(String email) {
        if (Boolean.TRUE.equals(redis.hasKey(lockKey(email)))) {
            throw new TooManyAttemptsException();
        }
    }

    /** Counts unknown emails too, so the response never reveals whether an account exists. */
    public void recordFailure(String email) {
        Long failures = redis.opsForValue().increment(failKey(email));
        if (failures == null) {
            return;
        }
        if (failures == 1L) {
            redis.expire(failKey(email), window);
        }
        if (failures >= maxFailures) {
            redis.opsForValue().set(lockKey(email), "1", lockDuration);
            redis.delete(failKey(email));
        }
    }

    public void recordSuccess(String email) {
        redis.delete(failKey(email));
    }

    private static String norm(String email) {
        return email == null ? "" : email.trim().toLowerCase(Locale.ROOT);
    }

    private static String failKey(String email) { return "login:fail:" + norm(email); }
    private static String lockKey(String email) { return "login:lock:" + norm(email); }
}
