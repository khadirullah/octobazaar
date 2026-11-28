// Form checks that run in the browser before anything is sent.
// The services check everything again, so these only save the shopper a round trip.
// Each function returns an error message, or an empty string when the value is fine.

export function checkEmail(email) {
  if (!email.trim()) return 'Enter your email address';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return 'Enter a valid email address';
  return '';
}

// Spaces count toward the 8 characters, so a pass phrase works, but a password
// made of nothing else is too easy to guess. The users service has the same rule.
export function checkPassword(password) {
  if (password.length < 8) return 'Password needs at least 8 characters';
  if (password.trim() === '') return 'Password cannot be only spaces';
  return '';
}

export function checkName(name) {
  if (name.trim().length < 2) return 'Enter your name';
  return '';
}

export function checkPhone(phone) {
  if (!/^\d{10}$/.test(phone.trim())) return 'Phone number needs 10 digits';
  return '';
}

export function checkPincode(pincode) {
  if (!/^\d{6}$/.test(pincode.trim())) return 'Pincode needs 6 digits';
  return '';
}

export function checkOtp(otp) {
  if (!/^\d{6}$/.test(otp.trim())) return 'The code has 6 digits';
  return '';
}

// Returns an object with one message per field that has a problem.
export function checkAddress(address) {
  const errors = {};
  if (address.fullName.trim().length < 2) errors.fullName = 'Enter the name of the person receiving it';
  const phoneProblem = checkPhone(address.phone);
  if (phoneProblem) errors.phone = phoneProblem;
  if (address.line1.trim().length < 3) errors.line1 = 'Enter the house number and street';
  if (address.city.trim().length < 2) errors.city = 'Enter the city';
  if (address.state.trim().length < 2) errors.state = 'Enter the state';
  const pincodeProblem = checkPincode(address.pincode);
  if (pincodeProblem) errors.pincode = pincodeProblem;
  return errors;
}

export function onlyDigits(text) {
  return text.replace(/\D/g, '');
}

// What a phone field keeps as the shopper types or pastes: digits only, at most
// 10. A pasted number such as +91 90000 00000 or 090000 00000 loses its country
// code or leading 0, so the 10 digits that matter are kept.
export function phoneInput(text) {
  const digits = onlyDigits(text);
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits.slice(0, 10);
}

// What a pincode field keeps: digits only, at most 6, so 123 456 becomes 123456.
export function pincodeInput(text) {
  return onlyDigits(text).slice(0, 6);
}

// Why Pay cannot go ahead yet because of the delivery address, or an empty
// string when it can. While the new address form is open a saved address can
// still be picked above it, and paying would ship to that one instead of the
// address being typed, so the form has to be saved or cancelled first.
export function addressProblemAtPay({ addingAddress, savedCount, addressId }) {
  if (addingAddress) {
    return savedCount > 0
      ? 'Save your address first with the Save and use this address button, or press Cancel to use a saved one'
      : 'Save your address first with the Save and use this address button';
  }
  if (!addressId) return 'Pick a delivery address';
  return '';
}

// Shows a card number in groups of four, such as 4242 4242 4242 4242.
export function formatCardNumber(text) {
  return onlyDigits(text).slice(0, 19).replace(/(\d{4})(?=\d)/g, '$1 ');
}

// Returns an object with one message per card field that has a problem.
// `today` is passed in so the tests can fix the date.
export function checkCard(card, today = new Date()) {
  const errors = {};
  const digits = onlyDigits(card.cardNumber);
  if (digits.length < 12 || digits.length > 19) errors.cardNumber = 'Enter the full card number';

  const month = Number(card.expMonth);
  const year = Number(card.expYear);
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    errors.expiry = 'Pick the expiry month';
  } else if (!Number.isInteger(year) || year < 2000) {
    errors.expiry = 'Pick the expiry year';
  } else {
    const thisYear = today.getFullYear();
    const thisMonth = today.getMonth() + 1;
    if (year < thisYear || (year === thisYear && month < thisMonth)) {
      errors.expiry = 'This card has expired';
    }
  }

  if (!/^\d{3}$/.test(card.cvv)) errors.cvv = 'CVV has 3 digits';
  if (card.nameOnCard.trim().length < 2) errors.nameOnCard = 'Enter the name on the card';
  return errors;
}

export function hasErrors(errors) {
  return Object.keys(errors).length > 0;
}
