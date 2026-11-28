package com.octobazaar.orders.clients;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.octobazaar.orders.OctobazaarProperties;
import com.octobazaar.orders.api.ApiException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;

/** Reads a shopper's saved address from the users service. */
@Component
public class UsersClient {

    private static final Logger log = LoggerFactory.getLogger(UsersClient.class);

    private final RestClient restClient;
    private final String internalToken;

    public UsersClient(OctobazaarProperties properties) {
        this.restClient = RestClients.forBaseUrl(properties.usersUrl());
        this.internalToken = properties.internalToken();
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Address(String fullName, String phone, String line1, String line2,
                          String city, String state, String pincode) {
    }

    public Address getAddress(String userId, String addressId) {
        try {
            return restClient.get()
                    .uri("/internal/users/{userId}/addresses/{addressId}", userId, addressId)
                    .header("X-Internal-Token", internalToken)
                    .retrieve()
                    .body(Address.class);
        } catch (HttpClientErrorException.NotFound notFound) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "That address was not found in your account");
        } catch (RestClientException error) {
            log.error("users service call failed: {}", error.getMessage());
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "The users service is not reachable, try again soon");
        }
    }
}
