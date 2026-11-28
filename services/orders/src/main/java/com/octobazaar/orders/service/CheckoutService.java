package com.octobazaar.orders.service;

import com.octobazaar.orders.api.ApiException;
import com.octobazaar.orders.auth.CurrentUser;
import com.octobazaar.orders.clients.CartClient;
import com.octobazaar.orders.clients.CatalogClient;
import com.octobazaar.orders.clients.CatalogClient.ReservedItem;
import com.octobazaar.orders.clients.CatalogClient.StockItem;
import com.octobazaar.orders.clients.UsersClient;
import com.octobazaar.orders.domain.OrderItem;
import com.octobazaar.orders.domain.ShippingAddress;
import com.octobazaar.orders.domain.ShopOrder;
import java.time.Instant;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

/**
 * Turns a cart into an order. The steps run in this order on purpose:
 * address, cart, stock, save the order with its event, empty the cart.
 */
@Service
public class CheckoutService {

    private static final Logger log = LoggerFactory.getLogger(CheckoutService.class);

    private final UsersClient usersClient;
    private final CartClient cartClient;
    private final CatalogClient catalogClient;
    private final OrderService orderService;

    public CheckoutService(UsersClient usersClient, CartClient cartClient, CatalogClient catalogClient,
                           OrderService orderService) {
        this.usersClient = usersClient;
        this.cartClient = cartClient;
        this.catalogClient = catalogClient;
        this.orderService = orderService;
    }

    public OrderView checkout(CurrentUser user, String addressId, String paymentToken) {
        if (!user.emailVerified()) {
            throw new ApiException(HttpStatus.FORBIDDEN, "Verify your email before placing an order");
        }

        // 1. The address, read from the users service so nobody can ship to someone else's address.
        UsersClient.Address address = usersClient.getAddress(user.id(), addressId);

        // 2. The cart.
        List<CartClient.CartItem> cartItems = cartClient.getCart(user.token()).items();
        if (cartItems == null || cartItems.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Your cart is empty");
        }

        // 3. Take the stock. Catalog's names and prices are the ones charged.
        List<StockItem> stockItems = cartItems.stream()
                .map(item -> new StockItem(item.productId(), item.quantity()))
                .toList();
        List<ReservedItem> reserved = catalogClient.reserve(stockItems);

        // 4. Save the order, waiting for payment, together with the ORDER_CREATED event
        //    that asks payments to charge the card. The relay sends the event a moment later.
        //    If the save fails, nobody will ever charge this order, so give the stock back.
        List<OrderItem> orderItems = reserved.stream()
                .map(item -> new OrderItem(item.productId(), item.name(), item.unitPricePaise(), item.quantity()))
                .toList();
        ShippingAddress shippingAddress = new ShippingAddress(
                address.fullName(), address.phone(), address.line1(), address.line2(),
                address.city(), address.state(), address.pincode());
        ShopOrder order;
        try {
            order = orderService.placeOrder(ShopOrder.placeNew(user.id(), user.email(), user.name(),
                    shippingAddress, paymentToken, orderItems, Instant.now()));
        } catch (RuntimeException saveFailed) {
            catalogClient.release(stockItems);
            throw saveFailed;
        }
        log.info("order {} placed by user {} for {} paise", order.getId(), user.id(), order.getTotalPaise());

        // 5. Empty the cart. A failure here is only logged.
        cartClient.clearCart(user.token());

        return orderService.getOwnOrder(user, order.getId());
    }
}
