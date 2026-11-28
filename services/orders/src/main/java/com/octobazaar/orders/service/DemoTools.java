package com.octobazaar.orders.service;

import com.octobazaar.orders.OctobazaarProperties;
import com.octobazaar.orders.api.ApiException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

/**
 * The switch for staff test tools, read from DEMO_TOOLS_ENABLED. When it is off, the tools
 * answer 404, so a shop with real customers shows no sign of them.
 */
@Component
public class DemoTools {

    private final boolean enabled;

    public DemoTools(OctobazaarProperties properties) {
        this.enabled = properties.demoToolsEnabled();
    }

    public boolean enabled() {
        return enabled;
    }

    public void requireEnabled() {
        if (!enabled) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Not found");
        }
    }
}
