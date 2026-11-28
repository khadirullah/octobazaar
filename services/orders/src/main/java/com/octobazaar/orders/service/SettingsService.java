package com.octobazaar.orders.service;

import com.octobazaar.orders.api.ApiException;
import com.octobazaar.orders.domain.ShopSettings;
import com.octobazaar.orders.domain.ShopSettingsRepository;
import java.time.Instant;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Reads and changes the shop settings, today only the return window, and reports the test tool switch. */
@Service
public class SettingsService {

    private static final Logger log = LoggerFactory.getLogger(SettingsService.class);

    private final ShopSettingsRepository repository;
    private final DemoTools demoTools;

    public SettingsService(ShopSettingsRepository repository, DemoTools demoTools) {
        this.repository = repository;
        this.demoTools = demoTools;
    }

    /** demoToolsEnabled tells the admin app whether to show the staff test tools. */
    public record SettingsView(int returnWindowDays, boolean demoToolsEnabled) {
    }

    @Transactional(readOnly = true)
    public SettingsView get() {
        return new SettingsView(current().getReturnWindowDays(), demoTools.enabled());
    }

    /** Applies to orders delivered from now on. Orders already delivered keep their last day. */
    @Transactional
    public SettingsView changeReturnWindowDays(Integer days) {
        if (days == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "returnWindowDays is required");
        }
        ShopSettings settings = current();
        try {
            settings.changeReturnWindowDays(days, Instant.now());
        } catch (IllegalArgumentException outOfRange) {
            throw new ApiException(HttpStatus.BAD_REQUEST, outOfRange.getMessage());
        }
        log.info("return window set to {} days", days);
        return new SettingsView(settings.getReturnWindowDays(), demoTools.enabled());
    }

    /** The settings row. Flyway creates it, so a missing row means the database was set up by hand. */
    @Transactional(readOnly = true)
    public ShopSettings current() {
        return repository.findById(ShopSettings.THE_ONLY_ID)
                .orElseThrow(() -> new IllegalStateException("shop_settings has no row, run the migrations"));
    }
}
