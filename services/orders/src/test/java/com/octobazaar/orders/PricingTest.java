package com.octobazaar.orders;

import static org.assertj.core.api.Assertions.assertThat;

import com.octobazaar.orders.domain.Pricing;
import com.octobazaar.orders.domain.ShopOrder;
import org.junit.jupiter.api.Test;

class PricingTest {

    @Test
    void ordersUnder499RupeesPayShipping() {
        Pricing pricing = Pricing.forSubtotal(49_899);

        assertThat(pricing.shippingPaise()).isEqualTo(4_900);
        assertThat(pricing.totalPaise()).isEqualTo(54_799);
    }

    @Test
    void ordersOf499RupeesOrMoreShipFree() {
        Pricing pricing = Pricing.forSubtotal(49_900);

        assertThat(pricing.shippingPaise()).isZero();
        assertThat(pricing.totalPaise()).isEqualTo(49_900);
    }

    @Test
    void gstIsTheEighteenPercentAlreadyInsideThePrice() {
        // 24,999.00 includes 3,813.41 of GST, the example in docs/api.md.
        assertThat(Pricing.forSubtotal(2_499_900).gstIncludedPaise()).isEqualTo(381_341);
        // 118.00 is 100.00 plus 18.00 of GST.
        assertThat(Pricing.forSubtotal(11_800).gstIncludedPaise()).isEqualTo(1_800);
    }

    @Test
    void gstIsNotAddedOnTop() {
        Pricing pricing = Pricing.forSubtotal(2_499_900);

        assertThat(pricing.totalPaise()).isEqualTo(2_499_900);
    }

    @Test
    void anOrderAddsUpItsLines() {
        ShopOrder order = TestOrders.pendingOrder(2_499_900, 99_900);

        assertThat(order.getSubtotalPaise()).isEqualTo(2_599_800);
        assertThat(order.getShippingPaise()).isZero();
        assertThat(order.getTotalPaise()).isEqualTo(2_599_800);
    }

    @Test
    void aCheapOrderAddsShippingToTheTotal() {
        ShopOrder order = TestOrders.pendingOrder(39_900);

        assertThat(order.getTotalPaise()).isEqualTo(44_800);
    }
}
