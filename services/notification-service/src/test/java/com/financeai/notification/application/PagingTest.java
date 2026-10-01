package com.financeai.notification.application;

import org.junit.jupiter.api.Test;
import org.springframework.data.domain.Sort;

import static org.junit.jupiter.api.Assertions.*;

class PagingTest {

    private static final Sort SORT = Sort.by("id");

    @Test
    void clampsSizeIntoOneToHundred() {
        assertEquals(100, Paging.of(0, 100000, SORT).getPageSize());
        assertEquals(1, Paging.of(0, 0, SORT).getPageSize());
        assertEquals(1, Paging.of(0, -5, SORT).getPageSize());
        assertEquals(20, Paging.of(3, 20, SORT).getPageSize());
        assertEquals(3, Paging.of(3, 20, SORT).getPageNumber());
    }

    @Test
    void negativePageIsABadRequest() {
        assertThrows(InvalidRequestException.class, () -> Paging.of(-1, 20, SORT));
    }
}
