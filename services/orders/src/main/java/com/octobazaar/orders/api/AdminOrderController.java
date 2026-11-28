package com.octobazaar.orders.api;

import com.octobazaar.orders.auth.TokenReader;
import com.octobazaar.orders.domain.OrderStatus;
import com.octobazaar.orders.service.DemoTools;
import com.octobazaar.orders.service.OrderService;
import com.octobazaar.orders.service.OrderView;
import com.octobazaar.orders.service.PageView;
import com.octobazaar.orders.service.SettingsService;
import com.octobazaar.orders.service.SettingsService.SettingsView;
import java.util.Map;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Routes for staff: every order, cancels, returns, the return window and today's numbers.
 * Shipping and delivery live in the shipping service.
 */
@RestController
@RequestMapping("/api/orders/admin")
public class AdminOrderController {

    private final TokenReader tokenReader;
    private final OrderService orderService;
    private final SettingsService settingsService;
    private final DemoTools demoTools;

    public AdminOrderController(TokenReader tokenReader, OrderService orderService, SettingsService settingsService,
                                DemoTools demoTools) {
        this.tokenReader = tokenReader;
        this.orderService = orderService;
        this.settingsService = settingsService;
        this.demoTools = demoTools;
    }

    public record ReasonRequest(String reason) {
    }

    public record ExtendReturnRequest(Integer days) {
    }

    public record SettingsRequest(Integer returnWindowDays) {
    }

    public record ReturnDeadlineRequest(String returnWindowEndsAt) {
    }

    @GetMapping("/orders")
    public PageView<OrderView> listOrders(
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestParam(required = false) String status,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "20") int pageSize) {
        tokenReader.requireAdmin(authorization);
        return orderService.listAllOrders(parseStatus(status), page, pageSize);
    }

    @GetMapping("/orders/{id}")
    public OrderView getOrder(@RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization,
                              @PathVariable String id) {
        tokenReader.requireAdmin(authorization);
        return orderService.getAnyOrder(OrderIds.parse(id));
    }

    @GetMapping("/stats")
    public Map<String, Object> stats(@RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization) {
        tokenReader.requireAdmin(authorization);
        return orderService.stats();
    }

    @PostMapping("/orders/{id}/cancel")
    public OrderView cancel(@RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization,
                            @PathVariable String id,
                            @RequestBody(required = false) ReasonRequest request) {
        tokenReader.requireAdmin(authorization);
        return orderService.cancelAsAdmin(OrderIds.parse(id), request == null ? null : request.reason());
    }

    @PostMapping("/orders/{id}/return/approve")
    public OrderView approveReturn(@RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization,
                                   @PathVariable String id) {
        tokenReader.requireAdmin(authorization);
        return orderService.approveReturn(OrderIds.parse(id));
    }

    @PostMapping("/orders/{id}/return/reject")
    public OrderView rejectReturn(@RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization,
                                  @PathVariable String id,
                                  @RequestBody(required = false) ReasonRequest request) {
        tokenReader.requireAdmin(authorization);
        return orderService.rejectReturn(OrderIds.parse(id), request == null ? null : request.reason());
    }

    @PostMapping("/orders/{id}/extend-return")
    public OrderView extendReturn(@RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization,
                                  @PathVariable String id,
                                  @RequestBody(required = false) ExtendReturnRequest request) {
        tokenReader.requireAdmin(authorization);
        return orderService.extendReturnWindow(OrderIds.parse(id), request == null ? null : request.days());
    }

    /** Staff test tool. Answers 404 unless DEMO_TOOLS_ENABLED is true, as if the route did not exist. */
    @PostMapping("/orders/{id}/return-deadline")
    public OrderView setReturnDeadline(@RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization,
                                       @PathVariable String id,
                                       @RequestBody(required = false) ReturnDeadlineRequest request) {
        demoTools.requireEnabled();
        tokenReader.requireAdmin(authorization);
        return orderService.setReturnDeadline(OrderIds.parse(id), request == null ? null : request.returnWindowEndsAt());
    }

    @GetMapping("/settings")
    public SettingsView getSettings(@RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization) {
        tokenReader.requireAdmin(authorization);
        return settingsService.get();
    }

    @PutMapping("/settings")
    public SettingsView changeSettings(@RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization,
                                       @RequestBody(required = false) SettingsRequest request) {
        tokenReader.requireAdmin(authorization);
        return settingsService.changeReturnWindowDays(request == null ? null : request.returnWindowDays());
    }

    private static OrderStatus parseStatus(String status) {
        if (status == null || status.isBlank()) {
            return null;
        }
        try {
            return OrderStatus.valueOf(status.trim().toUpperCase());
        } catch (IllegalArgumentException unknown) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Unknown status " + status);
        }
    }
}
