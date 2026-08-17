package com.financeai.vendor.infrastructure.persistence;

import com.financeai.vendor.domain.Vendor;
import com.financeai.vendor.domain.VendorStatus;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface VendorRepository extends JpaRepository<Vendor, Long> {

    boolean existsByEmail(String email);
    boolean existsByEmailAndIdNot(String email, Long id);
    boolean existsByTaxId(String taxId);
    boolean existsByTaxIdAndIdNot(String taxId, Long id);

    @Query("""
        SELECT v FROM Vendor v
        WHERE (:status IS NULL OR v.status = :status)
          AND (CAST(:category AS string) IS NULL OR LOWER(v.category) = LOWER(CAST(:category AS string)))
          AND (CAST(:search AS string) IS NULL
               OR LOWER(v.name) LIKE LOWER(CONCAT('%', CAST(:search AS string), '%'))
               OR LOWER(v.email) LIKE LOWER(CONCAT('%', CAST(:search AS string), '%')))
        """)
    Page<Vendor> search(
            @Param("status") VendorStatus status,
            @Param("category") String category,
            @Param("search") String search,
            Pageable pageable
    );
}
