import { describe, expect, it } from 'vitest';
import {
  addressProblemAtPay, checkAddress, checkCard, checkEmail, checkOtp, checkPassword, checkPhone, checkPincode,
  formatCardNumber, phoneInput, pincodeInput,
} from './validation.js';

describe('simple field checks', () => {
  it('checks email addresses', () => {
    expect(checkEmail('demo.customer@example.com')).toBe('');
    expect(checkEmail('demo.customer@example')).not.toBe('');
    expect(checkEmail('  ')).toBe('Enter your email address');
  });

  it('needs 8 characters in a password', () => {
    expect(checkPassword('1234567')).not.toBe('');
    expect(checkPassword('12345678')).toBe('');
  });

  it('refuses a password made only of spaces', () => {
    expect(checkPassword('        ')).toBe('Password cannot be only spaces');
    expect(checkPassword('\t \n     ')).toBe('Password cannot be only spaces');
    expect(checkPassword('\u00a0'.repeat(8))).toBe('Password cannot be only spaces');
    expect(checkPassword('  my secret  ')).toBe('');
  });

  it('needs 10 digits in a phone number', () => {
    expect(checkPhone('9000000000')).toBe('');
    expect(checkPhone('90000')).not.toBe('');
    expect(checkPhone('90000abcde')).not.toBe('');
  });

  it('needs 6 digits in a pincode and an OTP', () => {
    expect(checkPincode('123456')).toBe('');
    expect(checkPincode('5600')).not.toBe('');
    expect(checkOtp('123456')).toBe('');
    expect(checkOtp('12345a')).not.toBe('');
  });
});

describe('checkAddress', () => {
  it('passes a full address', () => {
    expect(
      checkAddress({
        fullName: 'Demo Customer',
        phone: '9000000000',
        line1: '123 Demo Street',
        line2: '',
        city: 'Demo City',
        state: 'Karnataka',
        pincode: '123456',
      }),
    ).toEqual({});
  });

  it('names every missing field', () => {
    const errors = checkAddress({ fullName: '', phone: '', line1: '', line2: '', city: '', state: '', pincode: '' });
    expect(Object.keys(errors).sort()).toEqual(['city', 'fullName', 'line1', 'phone', 'pincode', 'state']);
  });
});

describe('card checks', () => {
  const today = new Date('2026-11-28T00:00:00Z');
  const goodCard = { cardNumber: '4242 4242 4242 4242', expMonth: '12', expYear: '2030', cvv: '123', nameOnCard: 'Demo Customer' };

  it('passes a good test card', () => {
    expect(checkCard(goodCard, today)).toEqual({});
  });

  it('accepts a card that expires this month', () => {
    expect(checkCard({ ...goodCard, expMonth: '11', expYear: '2026' }, today)).toEqual({});
  });

  it('turns away an expired card', () => {
    expect(checkCard({ ...goodCard, expMonth: '10', expYear: '2026' }, today).expiry).toBe('This card has expired');
  });

  it('needs a 3-digit CVV and a full number', () => {
    const errors = checkCard({ ...goodCard, cvv: '12', cardNumber: '4242' }, today);
    expect(errors.cvv).toBeTruthy();
    expect(errors.cardNumber).toBeTruthy();
  });

  it('groups a card number in fours', () => {
    expect(formatCardNumber('4242424242424242')).toBe('4242 4242 4242 4242');
    expect(formatCardNumber('4242-4242')).toBe('4242 4242');
  });
});

describe('phone and pincode fields', () => {
  it('keep only digits, up to 10 for a phone and 6 for a pincode', () => {
    expect(phoneInput('90000abc00')).toBe('9000000');
    expect(phoneInput('90000000009')).toBe('9000000000');
    expect(pincodeInput('123 456')).toBe('123456');
    expect(pincodeInput('1234567')).toBe('123456');
    expect(pincodeInput('PIN')).toBe('');
  });

  it('drop the country code or the leading 0 of a pasted phone number', () => {
    expect(phoneInput('+91 90000 00000')).toBe('9000000000');
    expect(phoneInput('090000-00000')).toBe('9000000000');
    expect(phoneInput('(900) 000-0000')).toBe('9000000000');
  });
});

describe('addressProblemAtPay', () => {
  it('stops Pay while a new address is being typed, even with a saved one picked', () => {
    expect(addressProblemAtPay({ addingAddress: true, savedCount: 1, addressId: 'a1' })).toBe(
      'Save your address first with the Save and use this address button, or press Cancel to use a saved one',
    );
    expect(addressProblemAtPay({ addingAddress: true, savedCount: 0, addressId: '' })).toBe(
      'Save your address first with the Save and use this address button',
    );
  });

  it('asks for an address when none is picked, and lets a picked one through', () => {
    expect(addressProblemAtPay({ addingAddress: false, savedCount: 2, addressId: '' })).toBe('Pick a delivery address');
    expect(addressProblemAtPay({ addingAddress: false, savedCount: 2, addressId: 'a1' })).toBe('');
  });
});
