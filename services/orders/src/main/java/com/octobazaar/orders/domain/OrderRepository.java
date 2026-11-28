package com.octobazaar.orders.domain;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface OrderRepository extends JpaRepository<ShopOrder, Long> {

    Page<ShopOrder> findByUserId(String userId, Pageable pageable);

    Optional<ShopOrder> findByIdAndUserId(Long id, String userId);

    Page<ShopOrder> findByStatus(OrderStatus status, Pageable pageable);

    long countByCreatedAtGreaterThanEqual(Instant start);

    long countByStatus(OrderStatus status);

    @Query("""
            select coalesce(sum(o.totalPaise), 0) from ShopOrder o
            where o.paidAt >= :start and o.refundStatus = :refundStatus
            """)
    long sumTotalPaidSince(@Param("start") Instant start, @Param("refundStatus") RefundStatus refundStatus);

    @Query("select o.status as status, count(o) as count from ShopOrder o group by o.status")
    List<StatusCount> countGroupedByStatus();

    interface StatusCount {
        OrderStatus getStatus();

        long getCount();
    }
}
