import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { asksForNewCode, secondsToWait } from '../lib/otp.js';
import { orderStatusLabel, statusTone } from '../lib/status.js';

export function DemoStrip() {
  return (
    <div className="demo-strip" role="note">
      Demo shop. Payments are not real. Never enter a real card.
    </div>
  );
}

export function AuthorCredit() {
  return (
    <p className="author-credit">
      A DevOps practice project by Khadirullah Mohammad.{' '}
      <a href="https://khadirullah.com" target="_blank" rel="noopener noreferrer">
        khadirullah.com
      </a>
    </p>
  );
}

export function ErrorMessage({ message }) {
  if (!message) return null;
  return (
    <p className="alert alert-error" role="alert">
      {message}
    </p>
  );
}

// For a page that could not load what it shows, such as the cart while the cart
// service is down. It says why and offers another try, instead of an empty page
// that would look like there was nothing to show.
export function LoadFailed({ title, message, onRetry }) {
  return (
    <>
      <h1>{title}</h1>
      <ErrorMessage message={message} />
      <button type="button" className="button button-light" onClick={onRetry}>
        Try again
      </button>
    </>
  );
}

export function SuccessMessage({ message }) {
  if (!message) return null;
  return (
    <p className="alert alert-success" role="status">
      {message}
    </p>
  );
}

export function Loading({ text = 'Loading…' }) {
  return <p className="loading">{text}</p>;
}

export function StatusBadge({ status }) {
  return <span className={`badge badge-${statusTone(status)}`}>{orderStatusLabel(status)}</span>;
}

export function Field({ label, error, children, hint }) {
  return (
    <label className={`field${error ? ' field-has-error' : ''}`}>
      <span className="field-label">{label}</span>
      {children}
      {hint && !error && <span className="field-hint">{hint}</span>}
      {error && <span className="field-error">{error}</span>}
    </label>
  );
}

export function Pagination({ page, totalPages, onChange }) {
  if (!totalPages || totalPages <= 1) return null;
  return (
    <nav className="pagination" aria-label="Pages">
      <button type="button" className="button button-light" disabled={page <= 1} onClick={() => onChange(page - 1)}>
        Previous
      </button>
      <span>
        Page {page} of {totalPages}
      </span>
      <button
        type="button"
        className="button button-light"
        disabled={page >= totalPages}
        onClick={() => onChange(page + 1)}
      >
        Next
      </button>
    </nav>
  );
}

export function EmptyState({ title, children, actionTo, actionLabel }) {
  return (
    <div className="empty-state">
      <h2>{title}</h2>
      {children}
      {actionTo && (
        <Link className="button" to={actionTo}>
          {actionLabel}
        </Link>
      )}
    </div>
  );
}

// Counts down from `seconds` to 0. Used to show when a new code can be sent.
export function useCountdown(seconds) {
  const [left, setLeft] = useState(seconds);

  useEffect(() => {
    if (left <= 0) return undefined;
    const timer = setTimeout(() => setLeft(left - 1), 1000);
    return () => clearTimeout(timer);
  }, [left]);

  return [left, setLeft];
}

// The 6-digit code form used for the sign-up email, password reset, admin
// login and card payment. `onResend` is optional.
export function OtpForm({ sentTo, submitLabel, onSubmit, onResend, busyLabel = 'Checking…' }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [secondsLeft, setSecondsLeft] = useCountdown(60);

  async function submit(event) {
    event.preventDefault();
    setError('');
    setNotice('');
    if (!/^\d{6}$/.test(code)) {
      setError('The code has 6 digits');
      return;
    }
    setBusy(true);
    try {
      // Every caller leaves the page when the code is right, so the button stays
      // busy until then. Turning it back first would show it for a moment.
      await onSubmit(code);
    } catch (problem) {
      setError(problem.message);
      setBusy(false);
      // The form starts its wait when it opens, but the code may be older than the
      // form, such as a sign-up code opened again after it expired. When the
      // service says to ask for a new code, let the shopper do it now. If it is
      // still too soon, the service says how long to wait and resend shows that.
      if (asksForNewCode(problem.message)) setSecondsLeft(0);
    }
  }

  async function resend() {
    setError('');
    setNotice('');
    try {
      await onResend();
      setNotice('We sent a new code. The old one no longer works.');
      setCode('');
      setSecondsLeft(60);
    } catch (problem) {
      setError(problem.message);
      const wait = secondsToWait(problem.message);
      if (wait > 0) setSecondsLeft(wait);
    }
  }

  return (
    <form className="otp-form" onSubmit={submit} noValidate>
      {sentTo && (
        <p>
          We sent a 6-digit code to <strong>{sentTo}</strong>. It works for 5 minutes.
        </p>
      )}
      <Field label="Code">
        <input
          className="otp-input"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          value={code}
          onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
          autoFocus
        />
      </Field>
      <ErrorMessage message={error} />
      <SuccessMessage message={notice} />
      <div className="form-actions">
        <button className="button" type="submit" disabled={busy}>
          {busy ? busyLabel : submitLabel}
        </button>
        {onResend && (
          <button className="button button-light" type="button" onClick={resend} disabled={secondsLeft > 0}>
            {secondsLeft > 0 ? `Send a new code in ${secondsLeft}s` : 'Send a new code'}
          </button>
        )}
      </div>
    </form>
  );
}
