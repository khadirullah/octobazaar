package com.octobazaar.orders.auth;

/** The shopper or admin behind a request, read from their login token. */
public record CurrentUser(
        String id,
        String email,
        String name,
        String role,
        boolean emailVerified,
        String token) {

    public boolean isAdmin() {
        return "admin".equals(role);
    }
}
