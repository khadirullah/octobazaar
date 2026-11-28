// Every amount from the API is a whole number of paise. ₹24,999.00 is 2499900.

const rupees = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatRupees(paise) {
  if (!Number.isFinite(paise)) {
    return '';
  }
  return rupees.format(paise / 100);
}

// The percentage off the MRP, rounded down, such as 16 for 16% off.
// Returns 0 when there is no discount.
export function discountPercent(pricePaise, mrpPaise) {
  if (!mrpPaise || pricePaise >= mrpPaise) {
    return 0;
  }
  return Math.floor(((mrpPaise - pricePaise) * 100) / mrpPaise);
}

export const FREE_SHIPPING_FROM_PAISE = 49900;
export const SHIPPING_FEE_PAISE = 4900;

// The same rule the orders service uses, shown before checkout so the total holds no surprise.
export function shippingFor(subtotalPaise) {
  if (subtotalPaise <= 0) {
    return 0;
  }
  return subtotalPaise < FREE_SHIPPING_FROM_PAISE ? SHIPPING_FEE_PAISE : 0;
}

// Prices already include 18% GST. This is the GST part of a price, for the invoice.
export function gstIncluded(subtotalPaise) {
  return Math.round((subtotalPaise * 18) / 118);
}
