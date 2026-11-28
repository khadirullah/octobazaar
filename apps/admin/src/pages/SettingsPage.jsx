import { useEffect, useState } from 'react';
import { ErrorMessage, Field, Loading, SuccessMessage } from '../components/common.jsx';
import { api } from '../lib/api.js';
import { checkDays } from '../lib/validation.js';

const RETURN_DAYS = { min: 1, max: 60 };

export function SettingsPage() {
  const [saved, setSaved] = useState(null);
  const [days, setDays] = useState('');
  const [fieldError, setFieldError] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api('/api/orders/admin/settings')
      .then((settings) => {
        setSaved(settings);
        setDays(String(settings.returnWindowDays));
      })
      .catch((problem) => setError(problem.message));
  }, []);

  async function submit(event) {
    event.preventDefault();
    setError('');
    setMessage('');
    const problem = checkDays(days, RETURN_DAYS);
    setFieldError(problem);
    if (problem) return;

    setBusy(true);
    try {
      const settings = await api('/api/orders/admin/settings', {
        method: 'PUT',
        body: { returnWindowDays: Number(days.trim()) },
      });
      setSaved(settings);
      setDays(String(settings.returnWindowDays));
      setMessage(`Saved. Orders delivered from now on can be returned for ${settings.returnWindowDays} days.`);
    } catch (problemFromServer) {
      setError(problemFromServer.message);
    } finally {
      setBusy(false);
    }
  }

  // The heading stays while the settings load or fail, so the page never looks
  // like a different one.
  if (!saved) {
    return (
      <>
        <h1>Settings</h1>
        {error ? <ErrorMessage message={error} /> : <Loading text="Loading settings…" />}
      </>
    );
  }

  return (
    <>
      <h1>Settings</h1>
      <section className="panel">
        <h2>Return window</h2>
        <p>
          How many days a customer has to ask for a return, counted from delivery. It is{' '}
          <strong>{saved.returnWindowDays} days</strong> now.
        </p>
        <p className="muted">
          A change applies to orders delivered from now on. Orders already delivered keep the last day they got. To give
          one customer more time, open their order and extend its return window.
        </p>
        <form className="settings-form" onSubmit={submit} noValidate>
          <Field label="Days to return" error={fieldError} hint={`${RETURN_DAYS.min} to ${RETURN_DAYS.max} days`}>
            {/* The text stays as typed. Dropping a dot here would turn 2.5 into 25. */}
            <input inputMode="numeric" value={days} onChange={(event) => setDays(event.target.value)} />
          </Field>
          <ErrorMessage message={error} />
          <SuccessMessage message={message} />
          <button type="submit" className="button" disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </form>
      </section>
    </>
  );
}
