import { useState } from 'react';
import { checkAddress, hasErrors, phoneInput, pincodeInput } from '../lib/validation.js';
import { ErrorMessage, Field } from './common.jsx';

export const EMPTY_ADDRESS = {
  label: 'Home',
  fullName: '',
  phone: '',
  line1: '',
  line2: '',
  city: '',
  state: '',
  pincode: '',
};

const STATES = [
  'Andaman and Nicobar Islands', 'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chandigarh',
  'Chhattisgarh', 'Dadra and Nagar Haveli and Daman and Diu', 'Delhi', 'Goa', 'Gujarat', 'Haryana',
  'Himachal Pradesh', 'Jammu and Kashmir', 'Jharkhand', 'Karnataka', 'Kerala', 'Ladakh', 'Lakshadweep',
  'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Puducherry',
  'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand',
  'West Bengal',
];

// Add or edit one address. `onSave` gets the cleaned fields and should throw
// an error with a message when the service refuses them.
export function AddressForm({ initial = EMPTY_ADDRESS, submitLabel = 'Save address', onSave, onCancel }) {
  const [address, setAddress] = useState({ ...EMPTY_ADDRESS, ...initial });
  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState('');
  const [busy, setBusy] = useState(false);

  // `keep` tidies what was typed. The phone and pincode fields keep only digits,
  // and they have no maxLength, because the browser would cut a pasted
  // "+91 90000 00000" before it could be tidied. The tidy step caps the length.
  function update(field, keep = (text) => text) {
    return (event) => setAddress({ ...address, [field]: keep(event.target.value) });
  }

  async function submit(event) {
    event.preventDefault();
    setServerError('');
    const problems = checkAddress(address);
    setErrors(problems);
    if (hasErrors(problems)) return;

    setBusy(true);
    try {
      await onSave({
        label: address.label.trim() || 'Home',
        fullName: address.fullName.trim(),
        phone: address.phone.trim(),
        line1: address.line1.trim(),
        line2: address.line2.trim(),
        city: address.city.trim(),
        state: address.state.trim(),
        pincode: address.pincode.trim(),
      });
    } catch (problem) {
      setServerError(problem.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="address-form" onSubmit={submit} noValidate>
      <div className="form-grid">
        <Field label="Label" hint="Such as Home or Office">
          <input value={address.label} onChange={update('label')} maxLength={30} />
        </Field>
        <Field label="Full name" error={errors.fullName}>
          <input value={address.fullName} onChange={update('fullName')} autoComplete="name" />
        </Field>
        <Field label="Phone" error={errors.phone}>
          <input value={address.phone} onChange={update('phone', phoneInput)} inputMode="numeric" autoComplete="tel-national" />
        </Field>
        <Field label="Pincode" error={errors.pincode}>
          <input value={address.pincode} onChange={update('pincode', pincodeInput)} inputMode="numeric" autoComplete="postal-code" />
        </Field>
        <Field label="House number and street" error={errors.line1}>
          <input value={address.line1} onChange={update('line1')} autoComplete="address-line1" />
        </Field>
        <Field label="Area or landmark (optional)">
          <input value={address.line2} onChange={update('line2')} autoComplete="address-line2" />
        </Field>
        <Field label="City" error={errors.city}>
          <input value={address.city} onChange={update('city')} autoComplete="address-level2" />
        </Field>
        <Field label="State" error={errors.state}>
          <select value={address.state} onChange={update('state')} autoComplete="address-level1">
            <option value="">Pick a state</option>
            {STATES.map((state) => (
              <option key={state} value={state}>
                {state}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <ErrorMessage message={serverError} />
      <div className="form-actions">
        <button className="button" type="submit" disabled={busy}>
          {busy ? 'Saving…' : submitLabel}
        </button>
        {onCancel && (
          <button className="button button-light" type="button" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

export function AddressText({ address }) {
  return (
    <address className="address-text">
      <strong>{address.fullName}</strong>
      <br />
      {address.line1}
      {address.line2 ? `, ${address.line2}` : ''}
      <br />
      {address.city}, {address.state} {address.pincode}
      <br />
      Phone {address.phone}
    </address>
  );
}
