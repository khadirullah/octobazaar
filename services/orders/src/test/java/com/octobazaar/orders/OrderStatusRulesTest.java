package com.octobazaar.orders;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.octobazaar.orders.domain.OrderStateException;
import com.octobazaar.orders.domain.OrderStatus;
import com.octobazaar.orders.domain.RefundStatus;
import com.octobazaar.orders.domain.ReturnRequest;
import com.octobazaar.orders.domain.ReturnRequestStatus;
import com.octobazaar.orders.domain.ShopOrder;
import com.octobazaar.orders.service.OrderView;
import java.time.Duration;
import java.time.Instant;
import org.junit.jupiter.api.Test;

class OrderStatusRulesTest {

    private static final Instant DELIVERED_AT = Instant.parse("2026-11-20T12:00:00Z");

    @Test
    void aNewOrderWaitsForPayment() {
        ShopOrder order = TestOrders.pendingOrder(2_499_900);

        assertThat(order.getStatus()).isEqualTo(OrderStatus.PENDING_PAYMENT);
        assertThat(order.getRefundStatus()).isEqualTo(RefundStatus.NONE);
        assertThat(order.canCancel()).isFalse();
    }

    @Test
    void paymentSuccessMarksItPaid() {
        ShopOrder order = TestOrders.paidOrder();

        assertThat(order.getStatus()).isEqualTo(OrderStatus.PAID);
        assertThat(order.getCardLast4()).isEqualTo("4242");
        assertThat(order.canCancel()).isTrue();
    }

    @Test
    void paymentFailureKeepsTheReason() {
        ShopOrder order = TestOrders.pendingOrder(2_499_900);

        order.markPaymentFailed("Card declined", Instant.now());

        assertThat(order.getStatus()).isEqualTo(OrderStatus.PAYMENT_FAILED);
        assertThat(order.getFailureReason()).isEqualTo("Card declined");
    }

    @Test
    void paymentFailureRecordsWhenTheOrderEnded() {
        ShopOrder order = TestOrders.pendingOrder(2_499_900);
        Instant failedAt = Instant.parse("2026-11-29T15:33:00Z");

        order.markPaymentFailed("Card declined", failedAt);

        assertThat(order.getCancelledAt()).isEqualTo(failedAt);
        assertThat(OrderView.of(order, failedAt).cancelledAt()).isEqualTo("2026-11-29T15:33:00Z");
        assertThat(order.getRefundStatus()).isEqualTo(RefundStatus.NONE);
    }

    @Test
    void aPaidOrderCannotBePaidTwice() {
        ShopOrder order = TestOrders.paidOrder();

        assertThatThrownBy(() -> order.markPaid("pay_2", "Visa", "4242", Instant.now()))
                .isInstanceOf(OrderStateException.class);
    }

    @Test
    void cancellingAPaidOrderStartsARefund() {
        ShopOrder order = TestOrders.paidOrder();

        order.cancel("Changed my mind", Instant.now());

        assertThat(order.getStatus()).isEqualTo(OrderStatus.CANCELLED);
        assertThat(order.getRefundStatus()).isEqualTo(RefundStatus.PENDING);
        assertThat(order.getCancelReason()).isEqualTo("Changed my mind");
    }

    @Test
    void onlyPaidOrdersCanBeCancelled() {
        ShopOrder pending = TestOrders.pendingOrder(2_499_900);
        ShopOrder shipped = TestOrders.shippedOrder(Instant.now());

        assertThatThrownBy(() -> pending.cancel("x", Instant.now()))
                .isInstanceOf(OrderStateException.class)
                .hasMessage("Only paid orders can be cancelled");
        assertThatThrownBy(() -> shipped.cancel("x", Instant.now()))
                .hasMessage("Only paid orders can be cancelled");
    }

    @Test
    void shipThenOutForDeliveryThenDeliver() {
        ShopOrder order = TestOrders.paidOrder();

        order.ship("Octo Express", "OBX4821930576", DELIVERED_AT.minusSeconds(86_400));
        assertThat(order.getStatus()).isEqualTo(OrderStatus.SHIPPED);
        assertThat(order.getCourier()).isEqualTo("Octo Express");
        assertThat(order.getTrackingNumber()).isEqualTo("OBX4821930576");

        order.markOutForDelivery(DELIVERED_AT.minusSeconds(3_600));
        assertThat(order.getStatus()).isEqualTo(OrderStatus.OUT_FOR_DELIVERY);
        assertThat(order.getOutForDeliveryAt()).isEqualTo(DELIVERED_AT.minusSeconds(3_600));

        order.deliver(DELIVERED_AT, Duration.ofDays(7));
        assertThat(order.getStatus()).isEqualTo(OrderStatus.DELIVERED);
        assertThat(order.getReturnWindowEndsAt()).isEqualTo(DELIVERED_AT.plus(Duration.ofDays(7)));
    }

    @Test
    void eachShippingStepNeedsTheOneBefore() {
        ShopOrder pending = TestOrders.pendingOrder(2_499_900);
        ShopOrder paid = TestOrders.paidOrder();
        ShopOrder shipped = TestOrders.shippedOrder(Instant.now());

        assertThatThrownBy(() -> pending.ship("Octo Express", "OBX1", Instant.now()))
                .hasMessage("Only paid orders can be shipped");
        assertThatThrownBy(() -> paid.markOutForDelivery(Instant.now()))
                .hasMessage("Only shipped orders can go out for delivery");
        assertThatThrownBy(() -> shipped.deliver(Instant.now(), Duration.ofDays(7)))
                .hasMessage("Only orders out for delivery can be marked delivered");
    }

    @Test
    void anOrderOutForDeliveryCanNeitherBeCancelledNorReturned() {
        ShopOrder order = TestOrders.shippedOrder(Instant.now());
        order.markOutForDelivery(Instant.now());

        assertThat(order.canCancel()).isFalse();
        assertThat(order.canReturn(Instant.now())).isFalse();
    }

    @Test
    void theReturnWindowComesFromTheSettingAtDelivery() {
        ShopOrder order = TestOrders.deliveredOrder(DELIVERED_AT, Duration.ofDays(10));

        assertThat(order.getReturnWindowEndsAt()).isEqualTo(DELIVERED_AT.plus(Duration.ofDays(10)));
        assertThat(order.canReturn(DELIVERED_AT.plus(Duration.ofDays(9)))).isTrue();
        assertThat(order.canReturn(DELIVERED_AT.plus(Duration.ofDays(10)).plusSeconds(1))).isFalse();
    }

    @Test
    void aReturnIsAllowedOnTheLastDayOfTheWindow() {
        ShopOrder order = TestOrders.deliveredOrder(DELIVERED_AT);
        Instant lastMoment = DELIVERED_AT.plus(Duration.ofDays(7));

        assertThat(order.canReturn(lastMoment)).isTrue();
        order.requestReturn("Screen has a dead pixel", lastMoment);

        assertThat(order.getStatus()).isEqualTo(OrderStatus.RETURN_REQUESTED);
    }

    @Test
    void aReturnAfterTheWindowIsRefusedWithTheDateItClosed() {
        ShopOrder order = TestOrders.deliveredOrder(DELIVERED_AT);
        Instant tooLate = DELIVERED_AT.plus(Duration.ofDays(7)).plusSeconds(1);

        assertThat(order.canReturn(tooLate)).isFalse();
        // 20 November 12:00 UTC plus 7 days is 27 November 17:30 in India.
        assertThatThrownBy(() -> order.requestReturn("Too late", tooLate))
                .isInstanceOf(OrderStateException.class)
                .hasMessage("The return window for this order closed on 27 November 2026, 5:30 pm");
    }

    @Test
    void anExtensionCountsFromTheCurrentLastDay() {
        ShopOrder order = TestOrders.deliveredOrder(DELIVERED_AT);
        Instant stillOpen = DELIVERED_AT.plus(Duration.ofDays(2));

        order.extendReturnWindow(5, stillOpen);

        assertThat(order.getReturnWindowEndsAt()).isEqualTo(DELIVERED_AT.plus(Duration.ofDays(12)));
    }

    @Test
    void anExtensionAfterTheWindowClosedCountsFromNowAndReopensIt() {
        ShopOrder order = TestOrders.deliveredOrder(DELIVERED_AT);
        Instant afterClose = DELIVERED_AT.plus(Duration.ofDays(9));
        assertThat(order.canReturn(afterClose)).isFalse();

        order.extendReturnWindow(3, afterClose);

        assertThat(order.getReturnWindowEndsAt()).isEqualTo(afterClose.plus(Duration.ofDays(3)));
        assertThat(order.canReturn(afterClose.plus(Duration.ofDays(1)))).isTrue();
    }

    @Test
    void onlyDeliveredOrdersCanBeExtended() {
        ShopOrder paid = TestOrders.paidOrder();
        ShopOrder requested = TestOrders.deliveredOrder(DELIVERED_AT);
        requested.requestReturn("Wrong size", DELIVERED_AT.plusSeconds(60));

        assertThatThrownBy(() -> paid.extendReturnWindow(3, Instant.now()))
                .hasMessage("Only delivered orders can get more days to return");
        assertThatThrownBy(() -> requested.extendReturnWindow(3, DELIVERED_AT.plusSeconds(120)))
                .hasMessage("Only delivered orders can get more days to return");
    }

    @Test
    void anExtensionWorksAfterARejectedReturn() {
        ShopOrder order = TestOrders.deliveredOrder(DELIVERED_AT);
        order.requestReturn("Wrong size", DELIVERED_AT.plusSeconds(60));
        order.rejectReturn("Tag removed", DELIVERED_AT.plusSeconds(120));

        order.extendReturnWindow(3, DELIVERED_AT.plusSeconds(180));

        assertThat(order.getReturnWindowEndsAt()).isEqualTo(DELIVERED_AT.plus(Duration.ofDays(10)));
        assertThat(order.canReturn(DELIVERED_AT.plus(Duration.ofDays(9)))).isTrue();
    }

    @Test
    void aReturnDeadlineInThePastClosesTheWindowAtOnce() {
        ShopOrder order = TestOrders.deliveredOrder(DELIVERED_AT);
        Instant now = DELIVERED_AT.plus(Duration.ofDays(1));
        assertThat(order.canReturn(now)).isTrue();

        order.setReturnDeadline(now.minusSeconds(60), now);

        assertThat(order.getReturnWindowEndsAt()).isEqualTo(now.minusSeconds(60));
        assertThat(order.canReturn(now)).isFalse();
        assertThatThrownBy(() -> order.requestReturn("Wrong size", now))
                .isInstanceOf(OrderStateException.class);
    }

    @Test
    void aReturnDeadlineInTheFutureReopensAClosedWindow() {
        ShopOrder order = TestOrders.deliveredOrder(DELIVERED_AT);
        Instant afterClose = DELIVERED_AT.plus(Duration.ofDays(9));
        assertThat(order.canReturn(afterClose)).isFalse();

        order.setReturnDeadline(afterClose.plus(Duration.ofHours(2)), afterClose);

        assertThat(order.canReturn(afterClose.plus(Duration.ofHours(1)))).isTrue();
        assertThat(order.canReturn(afterClose.plus(Duration.ofHours(3)))).isFalse();
    }

    @Test
    void onlyDeliveredOrdersCanHaveTheirReturnDeadlineSet() {
        ShopOrder paid = TestOrders.paidOrder();
        ShopOrder requested = TestOrders.deliveredOrder(DELIVERED_AT);
        requested.requestReturn("Wrong size", DELIVERED_AT.plusSeconds(60));

        assertThatThrownBy(() -> paid.setReturnDeadline(Instant.now(), Instant.now()))
                .isInstanceOf(OrderStateException.class)
                .hasMessage("Only delivered orders can have their return deadline changed");
        assertThatThrownBy(() -> requested.setReturnDeadline(DELIVERED_AT, DELIVERED_AT.plusSeconds(120)))
                .hasMessage("Only delivered orders can have their return deadline changed");
    }

    @Test
    void onlyDeliveredOrdersCanBeReturned() {
        ShopOrder order = TestOrders.paidOrder();

        assertThat(order.canReturn(Instant.now())).isFalse();
        assertThatThrownBy(() -> order.requestReturn("No", Instant.now()))
                .hasMessage("Only delivered orders can be returned");
    }

    @Test
    void approvingAReturnStartsARefund() {
        ShopOrder order = TestOrders.deliveredOrder(DELIVERED_AT);
        order.requestReturn("Wrong size", DELIVERED_AT.plusSeconds(60));

        order.approveReturn(DELIVERED_AT.plusSeconds(120));

        assertThat(order.getStatus()).isEqualTo(OrderStatus.RETURNED);
        assertThat(order.getRefundStatus()).isEqualTo(RefundStatus.PENDING);
    }

    @Test
    void aRejectedReturnCanBeAskedForAgainAndThenApproved() {
        ShopOrder order = TestOrders.deliveredOrder(DELIVERED_AT);

        order.requestReturn("Wrong size", DELIVERED_AT.plusSeconds(60));
        order.rejectReturn("Tag removed", DELIVERED_AT.plusSeconds(120));

        assertThat(order.getStatus()).isEqualTo(OrderStatus.DELIVERED);
        assertThat(order.getReturnRejectionReason()).isEqualTo("Tag removed");
        assertThat(order.canReturn(DELIVERED_AT.plusSeconds(180))).isTrue();

        order.requestReturn("Wrong size, tag kept this time", DELIVERED_AT.plusSeconds(240));
        assertThat(order.getStatus()).isEqualTo(OrderStatus.RETURN_REQUESTED);
        assertThat(order.getReturnReason()).isEqualTo("Wrong size, tag kept this time");
        assertThat(order.getReturnRejectionReason()).isNull();

        order.approveReturn(DELIVERED_AT.plusSeconds(300));
        assertThat(order.getStatus()).isEqualTo(OrderStatus.RETURNED);
        assertThat(order.getRefundStatus()).isEqualTo(RefundStatus.PENDING);

        assertThat(order.getReturnRequests())
                .extracting(ReturnRequest::getStatus)
                .containsExactly(ReturnRequestStatus.REJECTED, ReturnRequestStatus.APPROVED);
        assertThat(order.getReturnRequests().get(0).getRejectionReason()).isEqualTo("Tag removed");
        assertThat(order.getReturnRequests().get(1).getDecidedAt()).isEqualTo(DELIVERED_AT.plusSeconds(300));
    }

    @Test
    void aCustomerCanAskManyTimesWhileTheWindowIsOpen() {
        ShopOrder order = TestOrders.deliveredOrder(DELIVERED_AT);

        for (int attempt = 1; attempt <= 3; attempt++) {
            Instant askedAt = DELIVERED_AT.plus(Duration.ofDays(attempt));
            order.requestReturn("Attempt " + attempt, askedAt);
            order.rejectReturn("Not this time", askedAt.plusSeconds(60));
        }

        assertThat(order.getReturnRequests()).hasSize(3);
        assertThat(order.canReturn(DELIVERED_AT.plus(Duration.ofDays(6)))).isTrue();
    }

    @Test
    void aSecondRequestAfterTheWindowClosedIsRefused() {
        ShopOrder order = TestOrders.deliveredOrder(DELIVERED_AT);
        order.requestReturn("Wrong size", DELIVERED_AT.plusSeconds(60));
        order.rejectReturn("Tag removed", DELIVERED_AT.plusSeconds(120));
        Instant tooLate = DELIVERED_AT.plus(Duration.ofDays(7)).plusSeconds(1);

        assertThat(order.canReturn(tooLate)).isFalse();
        assertThatThrownBy(() -> order.requestReturn("Again", tooLate))
                .isInstanceOf(OrderStateException.class)
                .hasMessage("The return window for this order closed on 27 November 2026, 5:30 pm");
        assertThat(order.getReturnRequests()).hasSize(1);
    }

    @Test
    void theOrderViewListsEveryReturnRequestOldestFirst() {
        ShopOrder order = TestOrders.deliveredOrder(DELIVERED_AT);
        order.requestReturn("Wrong size", DELIVERED_AT.plusSeconds(60));
        order.rejectReturn("Tag removed", DELIVERED_AT.plusSeconds(120));
        order.requestReturn("Still the wrong size", DELIVERED_AT.plusSeconds(180));

        OrderView view = OrderView.of(order, DELIVERED_AT.plusSeconds(200));

        assertThat(view.returnRequests()).extracting(OrderView.ReturnRequestView::reason)
                .containsExactly("Wrong size", "Still the wrong size");
        assertThat(view.returnRequests()).extracting(OrderView.ReturnRequestView::status)
                .containsExactly("REJECTED", "PENDING");
        assertThat(view.returnRequests().get(0).rejectionReason()).isEqualTo("Tag removed");
        assertThat(view.returnRejectionReason()).isNull();
        assertThat(view.canReturn()).isFalse();
    }

    @Test
    void returnDecisionsNeedAReturnRequest() {
        ShopOrder order = TestOrders.deliveredOrder(DELIVERED_AT);

        assertThatThrownBy(() -> order.approveReturn(Instant.now()))
                .hasMessage("Only orders with a return request can be approved");
        assertThatThrownBy(() -> order.rejectReturn("x", Instant.now()))
                .hasMessage("Only orders with a return request can be rejected");
    }

    @Test
    void refundCompletesOnlyWhenOneIsPending() {
        ShopOrder paid = TestOrders.paidOrder();
        assertThatThrownBy(() -> paid.markRefunded(Instant.now())).isInstanceOf(OrderStateException.class);

        paid.cancel("Changed my mind", Instant.now());
        paid.markRefunded(Instant.now());

        assertThat(paid.getRefundStatus()).isEqualTo(RefundStatus.REFUNDED);
        assertThat(paid.getRefundedAt()).isNotNull();
    }
}
