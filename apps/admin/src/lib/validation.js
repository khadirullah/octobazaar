import { rupeesToPaise } from './money.js';

// The lowest price the product form takes, ₹1. A price of 0 would give the
// product away, and the shop would show it as 100% off.
export const MIN_PRICE_PAISE = 100;

// A comma in the wrong place, such as "1,00", gets its own message, so staff
// know the comma is the problem and how to write paise instead.
const BAD_COMMA = 'Put commas only between digit groups, such as 1,00,000. For paise use a dot, such as 1.50';
const hasComma = (text) => String(text).includes(',');

// Checks the product form before it is sent. The catalog service checks
// everything again. Returns one message per field that has a problem.
export function checkProductForm(form, { isNew }) {
  const errors = {};

  if (isNew && !/^[A-Z]{2,5}-\d{3,6}$/.test(form.id.trim())) {
    errors.id = 'Use capital letters, a dash and digits, such as MOB-1001';
  }
  if (form.name.trim().length < 3) {
    errors.name = 'Name needs at least 3 characters';
  }
  if (!form.category) {
    errors.category = 'Pick a category';
  }

  const price = rupeesToPaise(form.price);
  const mrp = rupeesToPaise(form.mrp);
  if (price === null) errors.price = hasComma(form.price) ? BAD_COMMA : 'Enter a price such as 24999 or 24999.50';
  else if (price < MIN_PRICE_PAISE) errors.price = 'Price must be at least ₹1';
  if (mrp === null) errors.mrp = hasComma(form.mrp) ? BAD_COMMA : 'Enter an MRP such as 29999';
  if (price !== null && mrp !== null && price > mrp) {
    errors.price = 'Price cannot be more than the MRP';
  }

  if (!/^\d+$/.test(String(form.stock).trim())) {
    errors.stock = 'Stock is a whole number, 0 or more';
  }

  return errors;
}

export function checkOtp(otp) {
  if (!/^\d{6}$/.test(otp.trim())) return 'The code has 6 digits';
  return '';
}

// Checks a typed number of days. Returns a message, or an empty string when it is fine.
// The box takes the text exactly as typed, so 2.5 is refused here rather than
// turned into 25 by dropping the dot.
export function checkDays(value, { min, max }) {
  const text = String(value).trim();
  if (/^\d*[.,]\d*$/.test(text) && /\d/.test(text)) {
    return `Enter whole days only, ${min} to ${max}, with no dot or comma`;
  }
  if (!/^\d+$/.test(text)) return `Enter a whole number of days, ${min} to ${max}`;
  const days = Number(text);
  if (days < min || days > max) return `Pick ${min} to ${max} days`;
  return '';
}

// The reason staff give when they cancel an order or reject a return. The
// customer reads it in their email.
export const REASON_LIMITS = { min: 3, max: 200 };

// Counts characters after dropping the spaces at the ends, like the review hide
// reason and the service. An emoji or a rupee sign counts as one.
export function reasonLength(reason) {
  return [...(reason || '').trim()].length;
}

// The line under the reason box, so staff see the limits and how much they used.
export function reasonHint(reason) {
  return `The customer sees this reason in their email. ${REASON_LIMITS.min} to ${REASON_LIMITS.max} characters, ${reasonLength(reason)} used.`;
}

export function checkReason(reason) {
  const length = reasonLength(reason);
  if (length < REASON_LIMITS.min) {
    return `Write a reason of at least ${REASON_LIMITS.min} characters. The customer sees it in their email.`;
  }
  if (length > REASON_LIMITS.max) return `Keep the reason to ${REASON_LIMITS.max} characters or fewer`;
  return '';
}

export function hasErrors(errors) {
  return Object.keys(errors).length > 0;
}
