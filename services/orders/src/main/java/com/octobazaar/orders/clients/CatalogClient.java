package com.octobazaar.orders.clients;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.octobazaar.orders.OctobazaarProperties;
import com.octobazaar.orders.api.ApiException;
import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;

/** Holds and gives back stock in the catalog service for checkout. */
@Component
public class CatalogClient {

    private static final Logger log = LoggerFactory.getLogger(CatalogClient.class);

    private final RestClient restClient;
    private final String internalToken;

    public CatalogClient(OctobazaarProperties properties) {
        this.restClient = RestClients.forBaseUrl(properties.catalogUrl());
        this.internalToken = properties.internalToken();
    }

    public record StockItem(String productId, int quantity) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record ReservedItem(String productId, String name, int quantity, long unitPricePaise) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    record ReserveResponse(List<ReservedItem> items) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    record CatalogError(String error, String productId) {
    }

    /** Takes stock for every item or for none. The names and prices returned are the ones to charge. */
    public List<ReservedItem> reserve(List<StockItem> items) {
        try {
            ReserveResponse response = restClient.post()
                    .uri("/internal/stock/reserve")
                    .header("X-Internal-Token", internalToken)
                    .body(Map.of("items", items))
                    .retrieve()
                    .body(ReserveResponse.class);
            return response.items();
        } catch (HttpClientErrorException.Conflict conflict) {
            CatalogError body = conflict.getResponseBodyAs(CatalogError.class);
            String productId = body == null ? null : body.productId();
            String message = productId == null
                    ? "Some items in your cart are out of stock"
                    : "Not enough stock for " + productId + ", update your cart and try again";
            throw new ApiException(HttpStatus.CONFLICT, message,
                    productId == null ? Map.of() : Map.of("productId", productId));
        } catch (RestClientException error) {
            log.error("catalog reserve failed: {}", error.getMessage());
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "The catalog service is not reachable, try again soon");
        }
    }

    /** Gives stock back. Used when checkout fails after the stock was taken. */
    public void release(List<StockItem> items) {
        try {
            restClient.post()
                    .uri("/internal/stock/release")
                    .header("X-Internal-Token", internalToken)
                    .body(Map.of("items", items))
                    .retrieve()
                    .toBodilessEntity();
        } catch (RestClientException error) {
            log.error("could not give stock back for {}: {}", items, error.getMessage());
        }
    }
}
