import { describe, expect, it } from 'vitest';
import { checkDays, checkOtp, checkProductForm, checkReason, reasonHint, reasonLength } from './validation.js';

const goodForm = {
  id: 'MOB-1001',
  name: 'Zentro Nova 5G',
  category: 'mobiles',
  price: '24999',
  mrp: '29999',
  stock: '25',
};

describe('checkProductForm', () => {
  it('passes a good new product', () => {
    expect(checkProductForm(goodForm, { isNew: true })).toEqual({});
  });

  it('needs an id like MOB-1001 for a new product', () => {
    expect(checkProductForm({ ...goodForm, id: 'mob1001' }, { isNew: true }).id).toBeTruthy();
  });

  it('ignores the id when editing', () => {
    expect(checkProductForm({ ...goodForm, id: '' }, { isNew: false })).toEqual({});
  });

  it('refuses a price above the MRP', () => {
    expect(checkProductForm({ ...goodForm, price: '30000' }, { isNew: true }).price).toBe(
      'Price cannot be more than the MRP',
    );
  });

  it('refuses a price below ₹1, so a product is never given away', () => {
    expect(checkProductForm({ ...goodForm, price: '0' }, { isNew: true }).price).toBe('Price must be at least ₹1');
    expect(checkProductForm({ ...goodForm, price: '0.99' }, { isNew: true }).price).toBe('Price must be at least ₹1');
    expect(checkProductForm({ ...goodForm, price: '1' }, { isNew: true }).price).toBeUndefined();
  });

  it('says where commas go when one is in the wrong place', () => {
    const message = 'Put commas only between digit groups, such as 1,00,000. For paise use a dot, such as 1.50';
    expect(checkProductForm({ ...goodForm, price: '1,00' }, { isNew: true }).price).toBe(message);
    expect(checkProductForm({ ...goodForm, mrp: '2,00' }, { isNew: true }).mrp).toBe(message);
    expect(checkProductForm({ ...goodForm, price: '24,999' }, { isNew: true }).price).toBeUndefined();
  });

  it('needs whole-number stock', () => {
    expect(checkProductForm({ ...goodForm, stock: '2.5' }, { isNew: true }).stock).toBeTruthy();
    expect(checkProductForm({ ...goodForm, stock: '-1' }, { isNew: true }).stock).toBeTruthy();
  });
});

describe('checkOtp', () => {
  it('needs exactly 6 digits', () => {
    expect(checkOtp('123456')).toBe('');
    expect(checkOtp('12345')).toBeTruthy();
  });
});

describe('checkDays', () => {
  it('accepts a whole number inside the range', () => {
    expect(checkDays('7', { min: 1, max: 60 })).toBe('');
    expect(checkDays(60, { min: 1, max: 60 })).toBe('');
    expect(checkDays(' 1 ', { min: 1, max: 30 })).toBe('');
  });

  it('refuses numbers outside the range', () => {
    expect(checkDays('0', { min: 1, max: 60 })).toBe('Pick 1 to 60 days');
    expect(checkDays('31', { min: 1, max: 30 })).toBe('Pick 1 to 30 days');
  });

  it('refuses anything that is not a whole number', () => {
    expect(checkDays('', { min: 1, max: 60 })).toBe('Enter a whole number of days, 1 to 60');
    expect(checkDays('-3', { min: 1, max: 60 })).toBe('Enter a whole number of days, 1 to 60');
    expect(checkDays('7 days', { min: 1, max: 60 })).toBe('Enter a whole number of days, 1 to 60');
  });

  it('refuses part of a day with its own message, instead of reading 2.5 as 25', () => {
    expect(checkDays('2.5', { min: 1, max: 30 })).toBe('Enter whole days only, 1 to 30, with no dot or comma');
    expect(checkDays('2,5', { min: 1, max: 30 })).toBe('Enter whole days only, 1 to 30, with no dot or comma');
    expect(checkDays('.5', { min: 1, max: 60 })).toBe('Enter whole days only, 1 to 60, with no dot or comma');
    expect(checkDays('7.', { min: 1, max: 60 })).toBe('Enter whole days only, 1 to 60, with no dot or comma');
  });
});

describe('checkReason', () => {
  it('says the shortest reason it takes, counting after the spaces at the ends', () => {
    const tooShort = 'Write a reason of at least 3 characters. The customer sees it in their email.';
    expect(checkReason('')).toBe(tooShort);
    expect(checkReason('  ab  ')).toBe(tooShort);
    expect(checkReason('abc')).toBe('');
  });

  it('counts a rupee sign as one character and stops at 200', () => {
    expect(checkReason('₹'.repeat(200))).toBe('');
    expect(checkReason('a'.repeat(201))).toBe('Keep the reason to 200 characters or fewer');
  });
});

describe('reasonLength and reasonHint', () => {
  it('counts like the check, after the spaces at the ends, with a rupee sign as one', () => {
    expect(reasonLength('  Out of stock.  ')).toBe(13);
    expect(reasonLength('₹₹₹')).toBe(3);
    expect(reasonLength(undefined)).toBe(0);
  });

  it('says the limits and how many characters are used', () => {
    expect(reasonHint('')).toBe('The customer sees this reason in their email. 3 to 200 characters, 0 used.');
    expect(reasonHint(' Out of stock. ')).toBe(
      'The customer sees this reason in their email. 3 to 200 characters, 13 used.',
    );
  });
});
