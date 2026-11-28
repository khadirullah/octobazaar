package com.octobazaar.orders.api;

import com.octobazaar.orders.auth.CurrentUser;
import com.octobazaar.orders.auth.TokenReader;
import com.octobazaar.orders.service.CheckoutService;
import com.octobazaar.orders.service.OrderService;
import com.octobazaar.orders.service.OrderView;
import com.octobazaar.orders.service.PageView;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** Routes for shoppers: checkout, their own orders, cancel and return. */
@RestController
@RequestMapping("/api/orders")
public class OrderController {

    private final TokenReader tokenReader;
    private final CheckoutService checkoutService;
    private final OrderService orderService;

    public OrderController(TokenReader tokenReader, CheckoutService checkoutService, OrderService orderService) {
        this.tokenReader = tokenReader;
        this.checkoutService = checkoutService;
        this.orderService = orderService;
    }

    public record CheckoutRequest(@NotBlank String addressId, @NotBlank String paymentToken) {
    }

    public record ReasonRequest(String reason) {
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public OrderView checkout(@RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization,
                              @Valid @RequestBody CheckoutRequest request) {
        CurrentUser user = tokenReader.requireUser(authorization);
        return checkoutService.checkout(user, request.addressId(), request.paymentToken());
    }

    @GetMapping
    public PageView<OrderView> listMyOrders(
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "10") int pageSize) {
        CurrentUser user = tokenReader.requireUser(authorization);
        return orderService.listOwnOrders(user, page, pageSize);
    }

    @GetMapping("/{id}")
    public OrderView getMyOrder(@RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization,
                                @PathVariable String id) {
        CurrentUser user = tokenReader.requireUser(authorization);
        return orderService.getOwnOrder(user, OrderIds.parse(id));
    }

    @PostMapping("/{id}/cancel")
    public OrderView cancel(@RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization,
                            @PathVariable String id,
                            @RequestBody(required = false) ReasonRequest request) {
        CurrentUser user = tokenReader.requireUser(authorization);
        return orderService.cancelOwnOrder(user, OrderIds.parse(id), request == null ? null : request.reason());
    }

    @PostMapping("/{id}/return")
    public OrderView requestReturn(@RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization,
                                   @PathVariable String id,
                                   @RequestBody(required = false) ReasonRequest request) {
        CurrentUser user = tokenReader.requireUser(authorization);
        return orderService.requestReturn(user, OrderIds.parse(id), request == null ? null : request.reason());
    }
}
