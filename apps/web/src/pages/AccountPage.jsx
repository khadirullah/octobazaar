import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { AddressForm, AddressText } from '../components/AddressForm.jsx';
import { ErrorMessage, Field, Loading, SuccessMessage } from '../components/common.jsx';
import { MyDocuments } from '../components/Invoices.jsx';
import { api } from '../lib/api.js';
import { formatDate } from '../lib/status.js';
import { checkName, checkPassword, checkPhone, phoneInput } from '../lib/validation.js';

// A section whose data could not load keeps its heading, so the shopper can
// tell which part of the page the error is about.
function SectionLoadFailed({ title, what, message }) {
  return (
    <section className="panel">
      <h2>{title}</h2>
      <ErrorMessage message={`${what} could not load. ${message}`} />
    </section>
  );
}

function ProfileSection() {
  const [profile, setProfile] = useState(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api('/api/users/me')
      .then((me) => {
        setProfile(me);
        setName(me.name || '');
        setPhone(me.phone || '');
      })
      .catch((problem) => setError(problem.message));
  }, []);

  async function save(event) {
    event.preventDefault();
    setError('');
    setMessage('');
    const problem = checkName(name) || checkPhone(phone);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    try {
      const updated = await api('/api/users/me', { method: 'PUT', body: { name: name.trim(), phone: phone.trim() } });
      setProfile(updated);
      setMessage('Profile saved. The new name shows in the header the next time you log in.');
    } catch (problemFromServer) {
      setError(problemFromServer.message);
    } finally {
      setBusy(false);
    }
  }

  if (!profile) return error ? <SectionLoadFailed title="Profile" what="Your profile" message={error} /> : <Loading />;

  return (
    <section className="panel">
      <h2>Profile</h2>
      <p className="muted">
        {profile.email}{' '}
        {profile.emailVerified ? (
          <span className="badge badge-good">Verified</span>
        ) : (
          <Link to="/verify-email">Verify your email</Link>
        )}
        <br />
        Member since {formatDate(profile.createdAt)}
      </p>
      <form onSubmit={save} noValidate>
        <div className="form-grid">
          <Field label="Full name">
            <input value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" />
          </Field>
          <Field label="Mobile number">
            <input value={phone} onChange={(event) => setPhone(phoneInput(event.target.value))} inputMode="numeric" autoComplete="tel-national" />
          </Field>
        </div>
        <ErrorMessage message={error} />
        <SuccessMessage message={message} />
        <button className="button" type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Save profile'}
        </button>
      </form>
    </section>
  );
}

function PasswordSection() {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function save(event) {
    event.preventDefault();
    setError('');
    setMessage('');
    if (!currentPassword) {
      setError('Enter your current password');
      return;
    }
    const problem = checkPassword(newPassword);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    try {
      await api('/api/users/me/password', { method: 'POST', body: { currentPassword, newPassword } });
      setMessage('Password changed.');
      setCurrentPassword('');
      setNewPassword('');
    } catch (problemFromServer) {
      setError(problemFromServer.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <h2>Change password</h2>
      <form onSubmit={save} noValidate>
        <div className="form-grid">
          <Field label="Current password">
            <input type="password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} autoComplete="current-password" />
          </Field>
          <Field label="New password" hint="At least 8 characters">
            <input type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} autoComplete="new-password" />
          </Field>
        </div>
        <ErrorMessage message={error} />
        <SuccessMessage message={message} />
        <button className="button" type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Change password'}
        </button>
      </form>
    </section>
  );
}

function AddressesSection() {
  const [addresses, setAddresses] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setAddresses(await api('/api/users/me/addresses'));
    } catch (problem) {
      setError(problem.message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function run(action) {
    setError('');
    try {
      await action();
      await load();
    } catch (problem) {
      setError(problem.message);
    }
  }

  if (!addresses) return error ? <SectionLoadFailed title="Addresses" what="Your addresses" message={error} /> : <Loading />;

  return (
    <section className="panel">
      <h2>Addresses</h2>
      <ErrorMessage message={error} />
      {addresses.length === 0 && !adding && <p className="muted">You have no saved addresses yet.</p>}
      <ul className="address-list">
        {addresses.map((address) => (
          <li key={address.id} className="address-card">
            {editingId === address.id ? (
              <AddressForm
                initial={address}
                onCancel={() => setEditingId(null)}
                onSave={async (fields) => {
                  await api(`/api/users/me/addresses/${address.id}`, { method: 'PUT', body: fields });
                  setEditingId(null);
                  await load();
                }}
              />
            ) : (
              <>
                <div className="address-card-head">
                  <strong>{address.label}</strong>
                  {address.isDefault && <span className="badge badge-neutral">Default</span>}
                </div>
                <AddressText address={address} />
                <div className="address-card-actions">
                  <button type="button" className="link-button" onClick={() => setEditingId(address.id)}>
                    Edit
                  </button>
                  {!address.isDefault && (
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => run(() => api(`/api/users/me/addresses/${address.id}/default`, { method: 'POST' }))}
                    >
                      Make default
                    </button>
                  )}
                  <button
                    type="button"
                    className="link-button link-danger"
                    onClick={() => {
                      if (window.confirm('Delete this address?')) {
                        run(() => api(`/api/users/me/addresses/${address.id}`, { method: 'DELETE' }));
                      }
                    }}
                  >
                    Delete
                  </button>
                </div>
              </>
            )}
          </li>
        ))}
      </ul>
      {adding ? (
        <AddressForm
          submitLabel="Add address"
          onCancel={() => setAdding(false)}
          onSave={async (fields) => {
            await api('/api/users/me/addresses', { method: 'POST', body: fields });
            setAdding(false);
            await load();
          }}
        />
      ) : (
        <button type="button" className="button button-light" onClick={() => setAdding(true)}>
          Add a new address
        </button>
      )}
    </section>
  );
}

export function AccountPage() {
  return (
    <>
      <h1>Your account</h1>
      <div className="account-grid">
        <ProfileSection />
        <PasswordSection />
      </div>
      <AddressesSection />
      <MyDocuments />
    </>
  );
}
