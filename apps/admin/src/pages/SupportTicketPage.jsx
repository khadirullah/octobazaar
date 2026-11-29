import { useCallback, useEffect, useId, useState } from 'react';
import { Link, useParams } from 'react-router';
import { EmptyState, ErrorMessage, Loading, SuccessMessage } from '../components/common.jsx';
import { api } from '../lib/api.js';
import { formatDateTime } from '../lib/status.js';
import { REPLY_LIMITS, categoryLabel, checkReply } from '../lib/support.js';
import { TicketStatus } from './SupportPage.jsx';

function Thread({ messages }) {
  return (
    <ol className="ticket-thread" aria-label="Messages, oldest first">
      {messages.map((message) => (
        <li key={message.id} className={`ticket-message ticket-message-${message.from}`}>
          <div className="ticket-message-head">
            <strong>
              {message.authorName}
              {message.from === 'staff' ? ', staff' : ', customer'}
            </strong>
            <span className="muted">{formatDateTime(message.createdAt)}</span>
          </div>
          <p className="ticket-message-body">{message.body}</p>
        </li>
      ))}
    </ol>
  );
}

function ReplyForm({ ticket, onDone }) {
  const id = useId();
  const [text, setText] = useState('');
  const [problem, setProblem] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const count = [...text.trim()].length;

  async function submit(event) {
    event.preventDefault();
    setError('');
    const check = checkReply(text);
    setProblem(check);
    if (check) return;

    setBusy(true);
    try {
      const updated = await api(`/api/support/admin/tickets/${ticket.id}/messages`, {
        method: 'POST',
        body: { body: text.trim() },
      });
      setText('');
      onDone(updated, `Reply sent. ${ticket.customerName} gets an email about it.`);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate aria-label="Reply to the customer">
      <div className={`field${problem ? ' field-has-error' : ''}`}>
        <label className="field-label" htmlFor={`${id}-reply`}>
          Your reply
        </label>
        <textarea
          id={`${id}-reply`}
          rows={5}
          value={text}
          onChange={(event) => setText(event.target.value)}
          maxLength={REPLY_LIMITS.max + 50}
          aria-describedby={problem ? `${id}-count ${id}-error` : `${id}-count`}
          aria-invalid={problem ? true : undefined}
        />
        <span className="field-hint" id={`${id}-count`}>
          {count} of {REPLY_LIMITS.max} characters. The customer sees it signed "Octobazaar support".
        </span>
        {problem && (
          <span className="field-error" id={`${id}-error`}>
            {problem}
          </span>
        )}
      </div>
      <ErrorMessage message={error} />
      <button type="submit" className="button" disabled={busy}>
        {busy ? 'Sending…' : 'Send reply'}
      </button>
    </form>
  );
}

// Close and reopen. Closing emails the customer, so it asks first.
function StatusActions({ ticket, onDone }) {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function run(action, text) {
    setError('');
    setBusy(true);
    try {
      const updated = await api(`/api/support/admin/tickets/${ticket.id}/${action}`, { method: 'POST' });
      setConfirming(false);
      onDone(updated, text);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  if (ticket.status === 'CLOSED') {
    return (
      <>
        <p className="small">
          Closed {formatDateTime(ticket.closedAt)} by {ticket.closedBy === 'staff' ? 'staff' : 'the customer'}.
        </p>
        <ErrorMessage message={error} />
        <button
          type="button"
          className="button button-light"
          disabled={busy}
          onClick={() => run('reopen', 'The ticket is open again and waits for a reply.')}
        >
          Reopen ticket
        </button>
      </>
    );
  }

  if (!confirming) {
    return (
      <button type="button" className="button button-light" onClick={() => setConfirming(true)}>
        Close ticket
      </button>
    );
  }
  return (
    <div className="confirm-inline" role="group" aria-label="Close this ticket">
      <span>Close it and email the customer? They can reply within 14 days to open it again.</span>
      <ErrorMessage message={error} />
      <div className="form-actions">
        <button
          type="button"
          className="button button-small"
          disabled={busy}
          onClick={() => run('close', 'The ticket is closed and the customer gets an email.')}
        >
          {busy ? 'Closing…' : 'Yes, close it'}
        </button>
        <button type="button" className="button button-light button-small" onClick={() => setConfirming(false)}>
          Keep it open
        </button>
      </div>
    </div>
  );
}

export function SupportTicketPage() {
  const { id } = useParams();
  const [ticket, setTicket] = useState(null);
  const [error, setError] = useState('');
  const [notFound, setNotFound] = useState(false);
  const [notice, setNotice] = useState('');
  // Two replies in a row give the same notice. A new count makes it a new message,
  // so it scrolls into view again.
  const [noticeCount, setNoticeCount] = useState(0);

  const load = useCallback(async () => {
    try {
      setTicket(await api(`/api/support/admin/tickets/${encodeURIComponent(id)}`));
      setError('');
    } catch (problem) {
      setError(problem.message);
      setNotFound(problem.status === 404 || problem.status === 400);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  function afterAction(updated, text) {
    setTicket(updated);
    setNotice(text);
    setNoticeCount((count) => count + 1);
  }

  if (!ticket && !error) return <Loading text="Loading the ticket…" />;
  if (!ticket) {
    return (
      <EmptyState
        title={notFound ? 'Ticket not found' : 'Could not load this ticket'}
        actionTo="/support"
        actionLabel="Back to all tickets"
      >
        <p>
          {notFound
            ? `There is no ticket with the number ${id}. Check the number, or find the ticket in the inbox.`
            : error}
        </p>
      </EmptyState>
    );
  }

  return (
    <>
      <p>
        <Link to="/support">All tickets</Link>
      </p>
      <div className="page-head">
        <h1 className="ticket-title">{ticket.subject}</h1>
        <TicketStatus status={ticket.status} />
      </div>
      <p className="muted">
        Ticket #{ticket.id}, {categoryLabel(ticket.category)}, opened {formatDateTime(ticket.createdAt)}
      </p>
      <SuccessMessage key={noticeCount} message={notice} />

      <div className="two-column">
        <div>
          <section className="panel" aria-labelledby="thread-heading">
            <h2 id="thread-heading">Conversation</h2>
            <Thread messages={ticket.messages} />
          </section>
          <section className="panel" aria-labelledby="reply-heading">
            <h2 id="reply-heading">Reply</h2>
            {ticket.status === 'CLOSED' ? (
              <p className="muted">This ticket is closed. Reopen it to reply.</p>
            ) : (
              <ReplyForm ticket={ticket} onDone={afterAction} />
            )}
          </section>
        </div>

        <aside>
          <section className="panel" aria-labelledby="customer-heading">
            <h2 id="customer-heading">Customer</h2>
            <dl className="reasons">
              <div>
                <dt>Name</dt>
                <dd>{ticket.customerName}</dd>
              </div>
              <div>
                <dt>Email</dt>
                <dd className="ticket-email">{ticket.customerEmail}</dd>
              </div>
              <div>
                <dt>User id</dt>
                <dd>{ticket.userId}</dd>
              </div>
            </dl>
          </section>
          <section className="panel" aria-labelledby="order-heading">
            <h2 id="order-heading">Order</h2>
            {ticket.orderId ? (
              <p>
                <Link to={`/orders/${encodeURIComponent(ticket.orderId)}`}>Order #{ticket.orderId}</Link>
                <br />
                <span className="muted small">The customer linked it, and orders confirmed it is theirs.</span>
              </p>
            ) : (
              <p className="muted">The customer did not link an order.</p>
            )}
          </section>
          <section className="panel" aria-labelledby="status-heading">
            <h2 id="status-heading">Status</h2>
            <StatusActions ticket={ticket} onDone={afterAction} />
          </section>
        </aside>
      </div>
    </>
  );
}
