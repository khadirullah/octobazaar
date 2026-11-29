import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { EmptyState, ErrorMessage, Loading, Pagination, SuccessMessage } from '../components/common.jsx';
import { api } from '../lib/api.js';
import { formatDateTime } from '../lib/status.js';
import {
  CATEGORY_LABELS,
  TICKET_LIMITS,
  categoryLabel,
  checkNewTicket,
  checkReply,
  helpPathForOrder,
  messageCountLabel,
  messageCountText,
  nextStepText,
  orderChoiceText,
  orderIdFrom,
  ticketStatusLabel,
  ticketStatusTone,
} from '../lib/support.js';

function TicketStatus({ status }) {
  return <span className={`badge badge-${ticketStatusTone(status)}`}>{ticketStatusLabel(status)}</span>;
}

// A label, the control, a hint under it and its error. The hint and the error
// are tied to the control, so a screen reader reads them when it gets focus.
function FormField({ id, label, hint, error, children }) {
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined;
  return (
    <div className={`field${error ? ' field-has-error' : ''}`}>
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      {children({ id, 'aria-describedby': describedBy, 'aria-invalid': error ? true : undefined })}
      {hint && (
        <span className="field-hint" id={`${id}-hint`}>
          {hint}
        </span>
      )}
      {error && (
        <span className="field-error" id={`${id}-error`}>
          {error}
        </span>
      )}
    </div>
  );
}

// ---------- The list of the customer's tickets ----------

export function HelpPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const page = Number(searchParams.get('page')) || 1;
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let stillWanted = true;
    setError('');
    api(`/api/support/me/tickets?page=${page}&pageSize=10`)
      .then((data) => stillWanted && setResult(data))
      .catch((problem) => stillWanted && setError(problem.message));
    return () => {
      stillWanted = false;
    };
  }, [page]);

  // The Next button sits under the list, so a new page would open scrolled down,
  // with its heading behind the sticky header on a phone. Start it at the top. The
  // scroll waits for the new tickets and runs before the browser draws them, so the
  // top of the old page never shows on its own for a moment.
  const scrollUpWhenLoaded = useRef(false);
  useLayoutEffect(() => {
    if (result && scrollUpWhenLoaded.current) {
      scrollUpWhenLoaded.current = false;
      window.scrollTo(0, 0);
    }
  }, [result]);

  function changePage(newPage) {
    scrollUpWhenLoaded.current = true;
    setSearchParams({ page: String(newPage) });
  }

  return (
    <>
      <div className="page-head">
        <h1>Help and support</h1>
        <Link className="button" to="/help/new">
          Ask a question
        </Link>
      </div>
      <p className="muted">
        Ask about an order, a payment, a delivery, a return or your account. We answer here and send you an email when
        we reply.
      </p>

      <ErrorMessage message={error && `Your tickets could not be loaded. ${error}`} />
      {!result && !error && <Loading text="Loading your tickets…" />}
      {/* An old link such as /help?page=5 can point past the last page of a
          customer who does have tickets. */}
      {result && result.items.length === 0 && result.total > 0 && (
        <EmptyState title={`There is no page ${page}`} actionTo="/help" actionLabel="See your latest tickets">
          <p>
            Your tickets fill {result.totalPages} {result.totalPages === 1 ? 'page' : 'pages'}. The link may be old.
          </p>
        </EmptyState>
      )}
      {result && result.total === 0 && (
        <EmptyState title="No questions yet" actionTo="/help/new" actionLabel="Ask a question">
          <p>When you ask us something, the ticket and our answers show up here.</p>
        </EmptyState>
      )}
      {result && result.items.length > 0 && (
        <>
          <h2 className="visually-hidden">Your tickets</h2>
          <ul className="order-list">
            {result.items.map((ticket) => (
              <li key={ticket.id}>
                <Link to={`/help/tickets/${ticket.id}`} className="order-row ticket-row">
                  <div>
                    <strong className="ticket-subject">{ticket.subject}</strong>
                    <p className="order-row-items">
                      Ticket #{ticket.id} about {categoryLabel(ticket.category).toLowerCase()}
                      {ticket.orderId && `, order #${ticket.orderId}`}
                    </p>
                  </div>
                  <div className="order-row-side">
                    <TicketStatus status={ticket.status} />
                    <span className="muted">
                      {messageCountLabel(ticket.messageCount)}, last {formatDateTime(ticket.lastMessageAt)}
                    </span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
          <Pagination
            page={result.page}
            totalPages={result.totalPages}
            onChange={changePage}
          />
        </>
      )}
    </>
  );
}

// ---------- Opening a ticket ----------

// The customer's recent orders for the picker. A failed load leaves the picker
// with only the order from the link, so the form still works, and `failed` lets
// the page say why the list is empty.
function useRecentOrders() {
  const [orders, setOrders] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let stillWanted = true;
    api('/api/orders?page=1&pageSize=20')
      .then((data) => stillWanted && setOrders(data.items))
      .catch(() => stillWanted && setFailed(true))
      .finally(() => stillWanted && setLoaded(true));
    return () => {
      stillWanted = false;
    };
  }, []);

  return { orders, loaded, failed };
}

function orderPickerHint({ loaded, failed }) {
  if (!loaded) return 'Loading your orders…';
  if (failed) return 'Your orders could not load. You can still send the question without one.';
  return 'Your 20 newest orders. Pick one so we can look it up.';
}

export function NewTicketPage() {
  const formId = useId();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const linkedOrder = orderIdFrom(searchParams);
  const recentOrders = useRecentOrders();
  const { orders } = recentOrders;

  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState(linkedOrder ? 'order' : '');
  const [orderId, setOrderId] = useState(linkedOrder);
  const [message, setMessage] = useState('');
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const orderIsListed = orders.some((order) => order.id === orderId);

  async function submit(event) {
    event.preventDefault();
    setError('');
    const problems = checkNewTicket({ subject, category, orderId, message });
    setErrors(problems);
    if (Object.keys(problems).length > 0) return;

    setBusy(true);
    try {
      const ticket = await api('/api/support/me/tickets', {
        method: 'POST',
        body: { subject: subject.trim(), category, orderId: orderId || null, message: message.trim() },
      });
      navigate(`/help/tickets/${ticket.id}`, {
        state: { notice: 'We got your question. We will reply here and send you an email.' },
      });
    } catch (problem) {
      setError(problem.message);
      setBusy(false);
    }
  }

  return (
    <>
      <p>
        <Link to="/help">All your questions</Link>
      </p>
      <h1>Ask a question</h1>
      <form className="panel ticket-form" onSubmit={submit} noValidate aria-label="Ask a question">
        <FormField id={`${formId}-category`} label="What is it about?" error={errors.category}>
          {(props) => (
            <select {...props} value={category} onChange={(event) => setCategory(event.target.value)}>
              <option value="">Pick one</option>
              {Object.entries(CATEGORY_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          )}
        </FormField>

        <FormField
          id={`${formId}-order`}
          label="Which order? (optional)"
          hint={orderPickerHint(recentOrders)}
          error={errors.orderId}
        >
          {(props) => (
            <select {...props} value={orderId} onChange={(event) => setOrderId(event.target.value)}>
              <option value="">No order</option>
              {orderId && !orderIsListed && <option value={orderId}>Order #{orderId}</option>}
              {orders.map((order) => (
                <option key={order.id} value={order.id}>
                  {orderChoiceText(order)}
                </option>
              ))}
            </select>
          )}
        </FormField>

        <FormField
          id={`${formId}-subject`}
          label="Subject"
          hint={`${TICKET_LIMITS.subjectMin} to ${TICKET_LIMITS.subjectMax} characters`}
          error={errors.subject}
        >
          {(props) => (
            <input
              {...props}
              value={subject}
              onChange={(event) => setSubject(event.target.value)}
              maxLength={TICKET_LIMITS.subjectMax + 20}
              placeholder="For example, my parcel has not arrived"
            />
          )}
        </FormField>

        <FormField id={`${formId}-message`} label="Your question" hint={messageCountText(message)} error={errors.message}>
          {(props) => (
            <textarea
              {...props}
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              rows={6}
              maxLength={TICKET_LIMITS.messageMax + 50}
              placeholder="Tell us what happened and what you would like us to do."
            />
          )}
        </FormField>

        <p className="hint">Never write a card number or a password here.</p>
        <ErrorMessage message={error} />
        <div className="form-actions">
          <button type="submit" className="button" disabled={busy}>
            {busy ? 'Sending…' : 'Send question'}
          </button>
          <Link className="button button-light" to="/help">
            Cancel
          </Link>
        </div>
      </form>
    </>
  );
}

// ---------- One ticket with its thread ----------

function Thread({ messages }) {
  return (
    <ol className="ticket-thread" aria-label="Messages, oldest first">
      {messages.map((message) => (
        <li key={message.id} className={`ticket-message ticket-message-${message.from}`}>
          <div className="ticket-message-head">
            <strong>{message.from === 'staff' ? message.authorName : 'You'}</strong>
            <span className="muted">{formatDateTime(message.createdAt)}</span>
          </div>
          <p className="ticket-message-body">{message.body}</p>
        </li>
      ))}
    </ol>
  );
}

function ReplyForm({ ticket, onDone, onTooLate }) {
  const id = useId();
  const [text, setText] = useState('');
  const [problem, setProblem] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setError('');
    const check = checkReply(text);
    setProblem(check);
    if (check) return;

    setBusy(true);
    try {
      const updated = await api(`/api/support/me/tickets/${ticket.id}/messages`, {
        method: 'POST',
        body: { body: text.trim() },
      });
      setText('');
      onDone(updated, ticket.status === 'CLOSED' ? 'Your reply is sent and the ticket is open again.' : 'Your reply is sent.');
    } catch (failure) {
      // The days to reply ran out while the page was open. The page loads the
      // ticket again, which swaps this form for the way to ask a new question.
      if (failure.status === 409) {
        onTooLate(failure.message);
        return;
      }
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="ticket-reply" onSubmit={submit} noValidate aria-label="Reply">
      <FormField id={`${id}-reply`} label="Your reply" hint={messageCountText(text)} error={problem}>
        {(props) => (
          <textarea
            {...props}
            value={text}
            onChange={(event) => setText(event.target.value)}
            rows={4}
            maxLength={TICKET_LIMITS.messageMax + 50}
          />
        )}
      </FormField>
      <ErrorMessage message={error} />
      <button type="submit" className="button" disabled={busy}>
        {busy ? 'Sending…' : 'Send reply'}
      </button>
    </form>
  );
}

function CloseTicket({ ticket, onDone }) {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function close() {
    setError('');
    setBusy(true);
    try {
      const updated = await api(`/api/support/me/tickets/${ticket.id}/close`, { method: 'POST' });
      setConfirming(false);
      onDone(updated, 'The ticket is closed. Thanks for letting us know.');
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  if (!confirming) {
    return (
      <button type="button" className="button button-light" onClick={() => setConfirming(true)}>
        Close ticket
      </button>
    );
  }
  return (
    <div className="confirm-close" role="group" aria-label="Close this ticket">
      <p>Is your question answered? You can still reply within 14 days to open it again.</p>
      <ErrorMessage message={error} />
      <div className="form-actions">
        <button type="button" className="button" onClick={close} disabled={busy}>
          {busy ? 'Closing…' : 'Yes, close it'}
        </button>
        <button type="button" className="button button-light" onClick={() => setConfirming(false)}>
          Keep it open
        </button>
      </div>
    </div>
  );
}

export function TicketPage() {
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [ticket, setTicket] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(location.state?.notice || '');
  const noticeRef = useRef(null);

  // The browser keeps the state of a history entry across a reload and Back, so
  // "We got your question" would show again as if it was sent twice. The notice is
  // already in this page's own state, so drop it from the history entry.
  const noticeInHistory = Boolean(location.state?.notice);
  useEffect(() => {
    if (noticeInHistory) navigate(location.pathname + location.search, { replace: true, state: null });
  }, [noticeInHistory, navigate, location.pathname, location.search]);

  const load = useCallback(async () => {
    try {
      setTicket(await api(`/api/support/me/tickets/${encodeURIComponent(id)}`));
      setError('');
    } catch (problem) {
      setError(problem.message);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  function afterAction(updated, text) {
    setTicket(updated);
    setNotice(text);
  }

  // Says why the reply did not go, next to the way to ask a new question.
  const [tooLate, setTooLate] = useState('');
  function afterTooLate(message) {
    setTooLate(message);
    load();
  }

  // The reply box sits below the thread, far under the message, so bring the message
  // into view or the customer never sees it. The ticket changes with every reply, so
  // a second reply with the same message scrolls too. A layout effect scrolls before
  // the browser draws, so the page never shows at the old scroll position.
  useLayoutEffect(() => {
    if (notice) noticeRef.current?.scrollIntoView({ block: 'nearest' });
  }, [notice, ticket]);

  if (!ticket && error) {
    return (
      <>
        <ErrorMessage message={error} />
        <Link to="/help">Back to your tickets</Link>
      </>
    );
  }
  if (!ticket) return <Loading text="Loading your ticket…" />;

  return (
    <>
      <p>
        <Link to="/help">All your questions</Link>
      </p>
      <div className="order-head">
        <h1 className="ticket-title">{ticket.subject}</h1>
        <TicketStatus status={ticket.status} />
      </div>
      <p className="muted">
        Ticket #{ticket.id} about {categoryLabel(ticket.category).toLowerCase()}, opened {formatDateTime(ticket.createdAt)}.
        {ticket.orderId && (
          <>
            {' Linked order: '}
            <Link to={`/orders/${encodeURIComponent(ticket.orderId)}`}>#{ticket.orderId}</Link>
          </>
        )}
      </p>
      <div ref={noticeRef}>
        <SuccessMessage message={notice} />
      </div>

      <section className="panel" aria-labelledby="thread-heading">
        <h2 id="thread-heading">Conversation</h2>
        <Thread messages={ticket.messages} />
      </section>

      <section className="panel" aria-labelledby="reply-heading">
        <h2 id="reply-heading">{ticket.canReply ? 'Reply' : 'Need more help?'}</h2>
        <p>{nextStepText(ticket)}</p>
        {ticket.canReply ? (
          <ReplyForm ticket={ticket} onDone={afterAction} onTooLate={afterTooLate} />
        ) : (
          <>
            <ErrorMessage message={tooLate} />
            <Link className="button" to={ticket.orderId ? helpPathForOrder(ticket.orderId) : '/help/new'}>
              Ask a new question
            </Link>
          </>
        )}
        {ticket.status !== 'CLOSED' && (
          <div className="ticket-close">
            <CloseTicket ticket={ticket} onDone={afterAction} />
          </div>
        )}
      </section>
    </>
  );
}
