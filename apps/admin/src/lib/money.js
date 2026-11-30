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

// Turns what staff type in a price box, such as "24999", "1,00,000" or
// "24,999.50", into paise. Works on the text, not on floats, so 0.29 never
// becomes 28 paise. Commas must follow Indian digit grouping: three digits at
// the end, then pairs. "1,00" is refused, because it may mean ₹1 written with a
// decimal comma, and reading it as ₹100 would save the wrong price.
// Returns null when the text is not a price.
export function rupeesToPaise(text) {
  const cleaned = String(text).replace(/[₹\s]/g, '');
  const match = /^(\d+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.(\d{1,2}))?$/.exec(cleaned);
  if (!match) {
    return null;
  }
  const whole = Number(match[1].replace(/,/g, ''));
  const fraction = Number((match[2] || '').padEnd(2, '0'));
  return whole * 100 + fraction;
}

// The opposite of rupeesToPaise, for filling a price box. 2499950 becomes "24999.50".
export function paiseToRupeesText(paise) {
  const whole = Math.floor(paise / 100);
  const fraction = paise % 100;
  return fraction === 0 ? String(whole) : `${whole}.${String(fraction).padStart(2, '0')}`;
}
