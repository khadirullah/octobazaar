package com.octobazaar.orders.domain;

/**
 * Works out what the customer pays. Prices already include 18% GST.
 * Orders under ₹499 pay ₹49 for shipping.
 */
public record Pricing(long subtotalPaise, long shippingPaise, long gstIncludedPaise, long totalPaise) {

    public static final long FREE_SHIPPING_FROM_PAISE = 49_900;
    public static final long SHIPPING_FEE_PAISE = 4_900;

    public static Pricing forSubtotal(long subtotalPaise) {
        long shipping = subtotalPaise < FREE_SHIPPING_FROM_PAISE ? SHIPPING_FEE_PAISE : 0;
        return new Pricing(subtotalPaise, shipping, gstIncludedIn(subtotalPaise), subtotalPaise + shipping);
    }

    /** The GST part of a price that includes 18% GST, rounded to the nearest paisa. */
    static long gstIncludedIn(long pricePaise) {
        return Math.round(pricePaise * 18 / 118.0);
    }
}
