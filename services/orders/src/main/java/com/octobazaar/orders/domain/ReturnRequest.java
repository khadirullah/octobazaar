package com.octobazaar.orders.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.FetchType;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;
import java.time.Instant;

/**
 * One time a customer asked to return an order. An order keeps every request,
 * so staff deciding on a new one can see why earlier ones were rejected.
 */
@Entity
@Table(name = "return_requests")
public class ReturnRequest {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "order_id")
    private ShopOrder order;

    private String reason;

    @Enumerated(EnumType.STRING)
    private ReturnRequestStatus status;

    @Column(name = "requested_at")
    private Instant requestedAt;

    @Column(name = "decided_at")
    private Instant decidedAt;

    @Column(name = "rejection_reason")
    private String rejectionReason;

    protected ReturnRequest() {
    }

    ReturnRequest(ShopOrder order, String reason, Instant requestedAt) {
        this.order = order;
        this.reason = reason;
        this.status = ReturnRequestStatus.PENDING;
        this.requestedAt = requestedAt;
    }

    boolean isPending() {
        return status == ReturnRequestStatus.PENDING;
    }

    void approve(Instant now) {
        this.status = ReturnRequestStatus.APPROVED;
        this.decidedAt = now;
    }

    void reject(String reason, Instant now) {
        this.status = ReturnRequestStatus.REJECTED;
        this.rejectionReason = reason;
        this.decidedAt = now;
    }

    public Long getId() { return id; }
    public String getReason() { return reason; }
    public ReturnRequestStatus getStatus() { return status; }
    public Instant getRequestedAt() { return requestedAt; }
    public Instant getDecidedAt() { return decidedAt; }
    public String getRejectionReason() { return rejectionReason; }
}
