import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { isPastLastPage, tidyAddress } from '../lib/navigation.js';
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

// The order, ticket and settings pages show this above their forms, and the
// button that led to it can sit lower on the page. So a new message scrolls
// itself into view, just below the sticky header. To show the same text twice in
// a row, give the message a new key, so it counts as new. List pages use
// RowMessage instead.
export function SuccessMessage({ message }) {
  const ref = useRef(null);

  useEffect(() => {
    if (message) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [message]);

  if (!message) return null;
  return (
    <p className="alert alert-success" role="status" ref={ref}>
      {message}
    </p>
  );
}

// A message about one row of a list, such as "Order #42 shipped", shown right
// under that row. Staff work down a long list one row at a time, so a message at
// the top would pull the page away from the row they are on. It is a table row
// of its own across every column. Where the table turns into cards, the CSS joins
// it to the card of the row above. The page only moves when the row sits at the
// bottom edge of the screen, and then just far enough to show the message.
export function RowMessage({ columns, message, tone = 'success' }) {
  const ref = useRef(null);

  useEffect(() => {
    if (message) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [message]);

  if (!message) return null;
  return (
    <tr className="row-message" ref={ref}>
      <td colSpan={columns} data-label="">
        <p className={`alert alert-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
          {message}
        </p>
      </td>
    </tr>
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
  // An old link or a list that got shorter can ask for page 99 of 5.
  if (isPastLastPage({ page, totalPages })) {
    return (
      <nav className="pagination" aria-label="Pages">
        <span>
          There is no page {page}. This list has {totalPages === 1 ? '1 page' : `${totalPages} pages`}.
        </span>
        <button type="button" className="button button-light" onClick={() => onChange(totalPages)}>
          Go to page {totalPages}
        </button>
      </nav>
    );
  }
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

// Takes the values a list page ignored out of its address, so the address and
// the list always agree. `used` is described at tidyAddress. The address is
// replaced, not added, so Back still goes to the page before.
export function useTidyAddress(used) {
  const [searchParams, setSearchParams] = useSearchParams();
  const tidy = tidyAddress(searchParams, used);
  // Compared as text, so a new but equal set of values does not run it again.
  const tidyText = tidy === null ? null : tidy.toString();

  useEffect(() => {
    if (tidyText !== null) setSearchParams(new URLSearchParams(tidyText), { replace: true });
  }, [tidyText, setSearchParams]);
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

// The 6-digit code form for the second step of the admin login. `onResend` is optional.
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
      // The only caller, the login page, leaves the page when the code is right, so
      // the button stays busy until then. Turning it back first would show it for a moment.
      await onSubmit(code);
    } catch (problem) {
      setError(problem.message);
      setBusy(false);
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
