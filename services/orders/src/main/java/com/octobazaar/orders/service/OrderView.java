package com.octobazaar.orders.service;

import com.octobazaar.orders.domain.OrderItem;
import com.octobazaar.orders.domain.ReturnRequest;
import com.octobazaar.orders.domain.ShippingAddress;
import com.octobazaar.orders.domain.ShopOrder;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;

/** The order as the API returns it. See docs/api.md. */
public record OrderView(
        String id,
        String userId,
        String customerEmail,
        String customerName,
        String status,
        String refundStatus,
        List<Line> items,
        long subtotalPaise,
        long shippingPaise,
        long gstIncludedPaise,
        long totalPaise,
        Address shippingAddress,
        Payment payment,
        String courier,
        String trackingNumber,
        String failureReason,
        String cancelReason,
        String returnReason,
        String returnRejectionReason,
        List<ReturnRequestView> returnRequests,
        String createdAt,
        String paidAt,
        String shippedAt,
        String outForDeliveryAt,
        String deliveredAt,
        String cancelledAt,
        String returnRequestedAt,
        String returnedAt,
        String refundedAt,
        String returnWindowEndsAt,
        boolean canCancel,
        boolean canReturn) {

    public record Line(String productId, String name, int quantity, long unitPricePaise, long lineTotalPaise) {
    }

    public record Address(String fullName, String phone, String line1, String line2,
                          String city, String state, String pincode) {
    }

    public record Payment(String paymentId, String cardBrand, String cardLast4) {
    }

    /** One return request, oldest first in the list. */
    public record ReturnRequestView(String id, String reason, String status, String requestedAt,
                                    String decidedAt, String rejectionReason) {
    }

    public static OrderView of(ShopOrder order, Instant now) {
        List<Line> lines = order.getItems().stream().map(OrderView::line).toList();
        ShippingAddress address = order.getShippingAddress();
        Payment payment = order.getPaymentId() == null
                ? null
                : new Payment(order.getPaymentId(), order.getCardBrand(), order.getCardLast4());

        return new OrderView(
                String.valueOf(order.getId()),
                order.getUserId(),
                order.getCustomerEmail(),
                order.getCustomerName(),
                order.getStatus().name(),
                order.getRefundStatus().name(),
                lines,
                order.getSubtotalPaise(),
                order.getShippingPaise(),
                order.getGstIncludedPaise(),
                order.getTotalPaise(),
                new Address(address.getFullName(), address.getPhone(), address.getLine1(), address.getLine2(),
                        address.getCity(), address.getState(), address.getPincode()),
                payment,
                order.getCourier(),
                order.getTrackingNumber(),
                order.getFailureReason(),
                order.getCancelReason(),
                order.getReturnReason(),
                order.getReturnRejectionReason(),
                order.getReturnRequests().stream().map(OrderView::returnRequest).toList(),
                iso(order.getCreatedAt()),
                iso(order.getPaidAt()),
                iso(order.getShippedAt()),
                iso(order.getOutForDeliveryAt()),
                iso(order.getDeliveredAt()),
                iso(order.getCancelledAt()),
                iso(order.getReturnRequestedAt()),
                iso(order.getReturnedAt()),
                iso(order.getRefundedAt()),
                iso(order.getReturnWindowEndsAt()),
                order.canCancel(),
                order.canReturn(now));
    }

    private static Line line(OrderItem item) {
        return new Line(item.getProductId(), item.getProductName(), item.getQuantity(),
                item.getUnitPricePaise(), item.lineTotalPaise());
    }

    private static ReturnRequestView returnRequest(ReturnRequest request) {
        return new ReturnRequestView(String.valueOf(request.getId()), request.getReason(),
                request.getStatus().name(), iso(request.getRequestedAt()), iso(request.getDecidedAt()),
                request.getRejectionReason());
    }

    private static String iso(Instant instant) {
        return instant == null ? null : instant.truncatedTo(ChronoUnit.MILLIS).toString();
    }
}
