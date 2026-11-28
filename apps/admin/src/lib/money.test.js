import { describe, expect, it } from 'vitest';
import { formatRupees, paiseToRupeesText, rupeesToPaise } from './money.js';

describe('formatRupees', () => {
  it('shows paise as rupees with Indian digit grouping', () => {
    expect(formatRupees(2499900)).toBe('₹24,999.00');
    expect(formatRupees(1234567800)).toBe('₹1,23,45,678.00');
  });
});

describe('rupeesToPaise', () => {
  it('reads whole rupees', () => {
    expect(rupeesToPaise('24999')).toBe(2499900);
  });

  it('reads commas, the rupee sign and paise', () => {
    expect(rupeesToPaise('₹24,999.50')).toBe(2499950);
    expect(rupeesToPaise('0.29')).toBe(29);
    expect(rupeesToPaise('10.5')).toBe(1050);
  });

  it('refuses text that is not a price', () => {
    expect(rupeesToPaise('')).toBeNull();
    expect(rupeesToPaise('-5')).toBeNull();
    expect(rupeesToPaise('12.345')).toBeNull();
    expect(rupeesToPaise('abc')).toBeNull();
  });
});

describe('paiseToRupeesText', () => {
  it('drops .00 and keeps real paise', () => {
    expect(paiseToRupeesText(2499900)).toBe('24999');
    expect(paiseToRupeesText(2499950)).toBe('24999.50');
    expect(paiseToRupeesText(5)).toBe('0.05');
  });
});
