package com.financeai.gateway.config;

import org.springframework.cloud.gateway.filter.ratelimit.KeyResolver;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Primary;
import reactor.core.publisher.Mono;

import java.net.InetSocketAddress;

@Configuration
public class RateLimitConfig {

    /** Client IP (socket peer; X-Forwarded-For is client-controlled so it is deliberately not trusted). */
    @Bean
    public KeyResolver ipKeyResolver() {
        return exchange -> Mono.just(clientIp(exchange.getRequest().getRemoteAddress()));
    }

    /** Authenticated user (set by JwtValidationFilter, which runs first), falling back to the client IP. */
    @Bean
    @Primary // the factory needs one default; every route names its resolver explicitly
    public KeyResolver userKeyResolver() {
        return exchange -> {
            String email = exchange.getRequest().getHeaders().getFirst("X-User-Email");
            return Mono.just(email != null && !email.isBlank()
                ? "user:" + email
                : clientIp(exchange.getRequest().getRemoteAddress()));
        };
    }

    private static String clientIp(InetSocketAddress address) {
        return address == null || address.getAddress() == null ? "unknown" : address.getAddress().getHostAddress();
    }
}
