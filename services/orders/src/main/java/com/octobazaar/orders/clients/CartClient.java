package com.octobazaar.orders.clients;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.octobazaar.orders.OctobazaarProperties;
import com.octobazaar.orders.api.ApiException;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;

/**
 * Reads and empties the shopper's cart. Orders passes on the shopper's own token,
 * so the cart service sees the same user. Putting items back happens later, from a
 * payment event with no shopper token, so it uses the internal token instead.
 */
@Component
public class CartClient {

    private static final Logger log = LoggerFactory.getLogger(CartClient.class);

    private final RestClient restClient;
    private final String internalToken;

    public CartClient(OctobazaarProperties properties) {
        this.restClient = RestClients.forBaseUrl(properties.cartUrl());
        this.internalToken = properties.internalToken();
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record CartItem(String productId, String name, int quantity, boolean available) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Cart(List<CartItem> items) {
    }

    /** One product and how many of it go back into a cart. */
    public record ReturnedItem(String productId, int quantity) {
    }

    private record ReturnedItems(List<ReturnedItem> items) {
    }

    public Cart getCart(String userToken) {
        try {
            return restClient.get()
                    .uri("/api/cart")
                    .header("Authorization", "Bearer " + userToken)
                    .retrieve()
                    .body(Cart.class);
        } catch (HttpClientErrorException.Unauthorized unauthorized) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "Your login has expired or is not valid, log in again");
        } catch (RestClientException error) {
            log.error("cart service call failed: {}", error.getMessage());
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "The cart service is not reachable, try again soon");
        }
    }

    /** Empties the cart after checkout. A failure only leaves items in the cart, so it is logged, not raised. */
    public void clearCart(String userToken) {
        try {
            restClient.delete()
                    .uri("/api/cart")
                    .header("Authorization", "Bearer " + userToken)
                    .retrieve()
                    .toBodilessEntity();
        } catch (RestClientException error) {
            log.warn("could not empty the cart after checkout: {}", error.getMessage());
        }
    }

    /**
     * Puts a declined order's items back in the shopper's cart, which checkout emptied.
     * A failure only means the shopper adds them again, so it is logged, not raised.
     */
    public void putItemsBack(String userId, List<ReturnedItem> items) {
        try {
            restClient.post()
                    .uri("/internal/carts/{userId}/items", userId)
                    .header("X-Internal-Token", internalToken)
                    .body(new ReturnedItems(items))
                    .retrieve()
                    .toBodilessEntity();
        } catch (RestClientException error) {
            log.warn("could not put the items back in the cart of user {}: {}", userId, error.getMessage());
        }
    }
}
