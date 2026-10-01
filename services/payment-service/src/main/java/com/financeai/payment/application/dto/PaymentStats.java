package com.financeai.payment.application.dto;

import java.math.BigDecimal;

public record PaymentStats(long total, long completed, long failed, BigDecimal totalPaid) {}
