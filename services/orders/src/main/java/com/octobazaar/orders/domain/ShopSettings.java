package com.octobazaar.orders.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Duration;
import java.time.Instant;

/** Shop-wide settings an admin can change. The table holds exactly one row, with id 1. */
@Entity
@Table(name = "shop_settings")
public class ShopSettings {

    public static final short THE_ONLY_ID = 1;
    public static final int MIN_RETURN_WINDOW_DAYS = 1;
    public static final int MAX_RETURN_WINDOW_DAYS = 60;

    @Id
    private Short id;

    @Column(name = "return_window_days")
    private int returnWindowDays;

    @Column(name = "updated_at")
    private Instant updatedAt;

    protected ShopSettings() {
    }

    public int getReturnWindowDays() {
        return returnWindowDays;
    }

    public Duration returnWindow() {
        return Duration.ofDays(returnWindowDays);
    }

    public void changeReturnWindowDays(int days, Instant now) {
        if (days < MIN_RETURN_WINDOW_DAYS || days > MAX_RETURN_WINDOW_DAYS) {
            throw new IllegalArgumentException("returnWindowDays must be between "
                    + MIN_RETURN_WINDOW_DAYS + " and " + MAX_RETURN_WINDOW_DAYS);
        }
        this.returnWindowDays = days;
        this.updatedAt = now;
    }
}
