package com.financeai.audit;

import com.financeai.audit.application.AuditQueryService;
import com.financeai.audit.application.InvalidRequestException;
import com.financeai.audit.domain.AuditLog;
import com.financeai.audit.infrastructure.persistence.AuditLogRepository;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.domain.Specification;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

class AuditQueryServiceTest {

    AuditLogRepository repo = mock(AuditLogRepository.class);
    AuditQueryService service = new AuditQueryService(repo);

    @SuppressWarnings("unchecked")
    @Test
    void sizeIsClampedAndNegativePageRejected() {
        when(repo.findAll(any(Specification.class), any(Pageable.class))).thenReturn(new PageImpl<AuditLog>(List.of()));
        service.search(null, null, null, null, null, 0, 100000);
        var c = ArgumentCaptor.forClass(Pageable.class);
        verify(repo).findAll(any(Specification.class), c.capture());
        assertEquals(100, c.getValue().getPageSize());
        assertThrows(InvalidRequestException.class, () -> service.search(null, null, null, null, null, -1, 20));
    }

    @Test
    void likeWildcardsInSearchAreEscaped() {
        assertEquals("100\\%\\_a\\\\b", AuditQueryService.escapeLike("100%_a\\b"));
    }
}
