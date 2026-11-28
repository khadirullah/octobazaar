package com.octobazaar.orders;

import com.octobazaar.orders.domain.OrderItem;
import com.octobazaar.orders.domain.ShippingAddress;
import com.octobazaar.orders.domain.ShopOrder;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import org.springframework.test.util.ReflectionTestUtils;

/** Builds orders for tests without a database. */
public final class TestOrders {

    public static final Instant PLACED_AT = Instant.parse("2026-11-28T10:00:00Z");

    private TestOrders() {
    }

    public static ShopOrder pendingOrder(long... unitPricesPaise) {
        List<OrderItem> items = new ArrayList<>();
        for (int index = 0; index < unitPricesPaise.length; index++) {
            items.add(new OrderItem("MOB-100" + index, "Phone " + index, unitPricesPaise[index], 1));
        }
        ShippingAddress address = new ShippingAddress("Demo Customer", "9000000000", "123 Demo Street", "",
                "Demo City", "Karnataka", "123456");
        ShopOrder order = ShopOrder.placeNew("7", "demo.customer@example.com", "Demo Customer", address,
                "tok_test", items, PLACED_AT);
        ReflectionTestUtils.setField(order, "id", 42L);
        return order;
    }

    public static ShopOrder paidOrder() {
        ShopOrder order = pendingOrder(2_499_900);
        order.markPaid("pay_1", "Visa", "4242", PLACED_AT.plusSeconds(5));
        return order;
    }

    public static ShopOrder shippedOrder(Instant shippedAt) {
        ShopOrder order = paidOrder();
        order.ship("Octo Express", "OBX4821930576", shippedAt);
        return order;
    }

    /** Delivered with the default 7-day return window. */
    public static ShopOrder deliveredOrder(Instant deliveredAt) {
        return deliveredOrder(deliveredAt, Duration.ofDays(7));
    }

    public static ShopOrder deliveredOrder(Instant deliveredAt, Duration returnWindow) {
        ShopOrder order = shippedOrder(deliveredAt.minusSeconds(86_400));
        order.markOutForDelivery(deliveredAt.minusSeconds(3_600));
        order.deliver(deliveredAt, returnWindow);
        return order;
    }
}
