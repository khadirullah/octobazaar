import { describe, expect, it } from 'vitest';
import { discountPercent, formatRupees, gstIncluded, shippingFor } from './money.js';

describe('formatRupees', () => {
  it('shows paise as rupees with Indian digit grouping', () => {
    expect(formatRupees(2499900)).toBe('₹24,999.00');
    expect(formatRupees(1234567800)).toBe('₹1,23,45,678.00');
  });

  it('keeps the paise', () => {
    expect(formatRupees(4950)).toBe('₹49.50');
    expect(formatRupees(0)).toBe('₹0.00');
  });

  it('returns an empty string for a missing amount', () => {
    expect(formatRupees(undefined)).toBe('');
  });
});

describe('discountPercent', () => {
  it('rounds the discount down', () => {
    expect(discountPercent(2499900, 2999900)).toBe(16);
  });

  it('is 0 when the price is not below the MRP', () => {
    expect(discountPercent(1000, 1000)).toBe(0);
    expect(discountPercent(1000, 0)).toBe(0);
  });
});

describe('shippingFor', () => {
  it('charges ₹49 under ₹499', () => {
    expect(shippingFor(49899)).toBe(4900);
  });

  it('is free from ₹499', () => {
    expect(shippingFor(49900)).toBe(0);
  });

  it('is free for an empty cart', () => {
    expect(shippingFor(0)).toBe(0);
  });
});

describe('gstIncluded', () => {
  it('matches the example in the API contract', () => {
    expect(gstIncluded(2499900)).toBe(381341);
  });
});
