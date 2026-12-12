package com.financeai.invoice.infrastructure.persistence;

import com.financeai.invoice.domain.Invoice;
import com.financeai.invoice.domain.InvoiceStatus;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.data.jpa.repository.Query;

import org.springframework.data.repository.query.Param;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;

public interface InvoiceRepository extends JpaRepository<Invoice, Long>, JpaSpecificationExecutor<Invoice> {

    /** One row per status: [status, count, sum(totalAmount)]. */
    @Query("select i.status, count(i), coalesce(sum(i.totalAmount), 0) from Invoice i group by i.status")
    List<Object[]> statusSummary();

    /** One row per month since {@code from}, REJECTED excluded: [year, month, count, sum(total), sum(total where PAID)]. */
    @Query("""
            select year(i.issueDate), month(i.issueDate), count(i), coalesce(sum(i.totalAmount), 0),
                   coalesce(sum(case when i.status = com.financeai.invoice.domain.InvoiceStatus.PAID then i.totalAmount else 0 end), 0)
            from Invoice i
            where i.issueDate >= :from and i.status <> com.financeai.invoice.domain.InvoiceStatus.REJECTED
            group by year(i.issueDate), month(i.issueDate)
            """)
    List<Object[]> monthlyTrend(@Param("from") LocalDate from);

    /** One row per risk level: [riskLevel or null, count]. */
    @Query("select i.riskLevel, count(i) from Invoice i group by i.riskLevel")
    List<Object[]> riskSummary();

    long countByRiskLevel(String riskLevel);

    long countByStatus(InvoiceStatus status);

    long countByStatusAndApprovedAtBefore(InvoiceStatus status, OffsetDateTime before);
}
