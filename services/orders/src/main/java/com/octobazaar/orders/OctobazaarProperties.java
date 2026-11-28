package com.octobazaar.orders;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Settings shared with the other Octobazaar services, filled from environment variables
 * through application.yml.
 *
 * demoToolsEnabled turns on staff test tools such as setting a return deadline by hand.
 * Keep it false anywhere real customers shop.
 */
@ConfigurationProperties(prefix = "octobazaar")
public record OctobazaarProperties(
        String jwtSecret,
        String internalToken,
        String catalogUrl,
        String usersUrl,
        String cartUrl,
        boolean demoToolsEnabled) {
}
