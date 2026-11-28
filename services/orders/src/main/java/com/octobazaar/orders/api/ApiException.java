package com.octobazaar.orders.api;

import java.util.Map;
import org.springframework.http.HttpStatus;

/** An error that goes back to the caller as {"error": "..."} with the given status. */
public class ApiException extends RuntimeException {

    private final HttpStatus status;
    private final Map<String, Object> extraFields;

    public ApiException(HttpStatus status, String message) {
        this(status, message, Map.of());
    }

    public ApiException(HttpStatus status, String message, Map<String, Object> extraFields) {
        super(message);
        this.status = status;
        this.extraFields = extraFields;
    }

    public HttpStatus getStatus() {
        return status;
    }

    public Map<String, Object> getExtraFields() {
        return extraFields;
    }
}
