package com.financeai.invoice.infrastructure.messaging;

import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;

/** Turns on @Scheduled for {@link OutboxRelay}. */
@Configuration
@EnableScheduling
public class OutboxConfig {
}
