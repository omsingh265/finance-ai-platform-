package com.financeai.notification.application;

import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;

/** Single place that turns request page/size into a safe Pageable (size 1..100, page >= 0). */
public final class Paging {

    public static final int MAX_SIZE = 100;

    private Paging() {}

    public static Pageable of(int page, int size, Sort sort) {
        if (page < 0) throw new InvalidRequestException("page must be >= 0");
        return PageRequest.of(page, Math.min(Math.max(size, 1), MAX_SIZE), sort);
    }
}
