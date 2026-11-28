import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { EmptyState, ErrorMessage, Field, Loading, StatusBadge, SuccessMessage } from '../components/common.jsx';
import { api } from '../lib/api.js';
import { FIRST_YEAR, LAST_YEAR, checkDeadlineInput, indiaInputToIso, isoToIndiaInput } from '../lib/indiaTime.js';
import { formatRupees } from '../lib/money.js';
import { rejectedCount, returnRequestStatusLabel, returnRequestTone, returnRequests } from '../lib/returns.js';
import { formatDateTime, refundStatusLabel, returnWindowMessage, timelineSteps } from '../lib/status.js';
import { REASON_LIMITS, checkDays, checkReason, reasonHint } from '../lib/validation.js';

const POLL_EVERY_MS = 3000;

const EXTEND_DAYS = { min: 1, max: 30 };

// What staff can do next, by order status. Each action matches one admin route
// in the orders service. `needsReason` actions ask for a reason first, and
// `doneText` says what happened once the service agrees.
// Shipping and delivery are not here. The shipping service owns them, on the Shipments page.
export const ACTIONS_BY_STATUS = {
  PAID: [
    {
      key: 'cancel',
      label: 'Cancel and refund',
      path: 'cancel',
      needsReason: true,
      danger: true,
      doneText: 'Done. The order is cancelled and the refund has started. The customer gets an email.',
    },
  ],
  RETURN_REQUESTED: [
    {
      key: 'approve',
      label: 'Approve return and refund',
      path: 'return/approve',
      doneText: 'Done. The return is approved and the refund has started. The customer gets an email.',
    },
    {
      key: 'reject',
      label: 'Reject return',
      path: 'return/reject',
      needsReason: true,
      danger: true,
      doneText:
        'Done. The return is rejected and the order stays delivered. The customer gets an email with your reason.',
    },
  ],
};

function ActionButtons({ order, onStart, onDone }) {
  const [pending, setPending] = useState(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const actions = ACTIONS_BY_STATUS[order.status] || [];

  if (actions.length === 0) {
    return <p className="muted">There is nothing to do on this order right now.</p>;
  }

  async function run(action) {
    onStart();
    setError('');
    const reasonProblem = action.needsReason ? checkReason(reason) : '';
    if (reasonProblem) {
      setError(reasonProblem);
      return;
    }
    setBusy(true);
    try {
      const updated = await api(`/api/orders/admin/orders/${order.id}/${action.path}`, {
        method: 'POST',
        body: action.needsReason ? { reason: reason.trim() } : undefined,
      });
      setPending(null);
      setReason('');
      onDone(updated, action.doneText);
    } catch (problem) {
      setError(problem.message);
    } finally {
      setBusy(false);
    }
  }

  // A second click confirms. Every action here emails the customer and some move money.
  if (pending) {
    return (
      <div className="action-form">
        <p>
          <strong>{pending.label}</strong> for order #{order.id}? The customer gets an email.
        </p>
        {pending.needsReason && (
          <Field label="Reason" hint={reasonHint(reason)}>
            <textarea
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              rows={2}
              maxLength={REASON_LIMITS.max}
            />
          </Field>
        )}
        <ErrorMessage message={error} />
        <div className="form-actions">
          <button
            type="button"
            className={`button${pending.danger ? ' button-danger' : ''}`}
            disabled={busy}
            onClick={() => run(pending)}
          >
            {busy ? 'Working…' : `Yes, ${pending.label.toLowerCase()}`}
          </button>
          <button
            type="button"
            className="button button-light"
            onClick={() => {
              setPending(null);
              setError('');
            }}
          >
            Go back
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="form-actions">
      {actions.map((action) => (
        <button
          key={action.key}
          type="button"
          className={`button${action.danger ? ' button-danger' : ''}`}
          onClick={() => setPending(action)}
        >
          {action.label}
        </button>
      ))}
    </div>
  );
}

// Where the parcel is. The shipping service moves it, and orders keeps a copy
// of the courier, the tracking number and the times.
function DeliveryPanel({ order }) {
  if (order.status === 'PAID') {
    return (
      <p>
        Waiting for the warehouse. Ship it from the{' '}
        <Link to="/shipments?status=READY_TO_SHIP">Shipments page</Link>.
      </p>
    );
  }
  if (!order.trackingNumber) {
    return <p className="muted">This order has not shipped.</p>;
  }
  return (
    <>
      <dl className="summary">
        <dt>Courier</dt>
        <dd>{order.courier}</dd>
        <dt>Tracking number</dt>
        <dd className="mono">{order.trackingNumber}</dd>
        <dt>Shipped</dt>
        <dd>{formatDateTime(order.shippedAt)}</dd>
        <dt>Out for delivery</dt>
        <dd>{order.outForDeliveryAt ? formatDateTime(order.outForDeliveryAt) : 'Not yet'}</dd>
        <dt>Delivered</dt>
        <dd>{order.deliveredAt ? formatDateTime(order.deliveredAt) : 'Not yet'}</dd>
        {order.returnWindowEndsAt && (
          <>
            <dt>Return window ends</dt>
            <dd>{formatDateTime(order.returnWindowEndsAt)}</dd>
          </>
        )}
      </dl>
      {(order.status === 'SHIPPED' || order.status === 'OUT_FOR_DELIVERY') && (
        <p className="hint">
          Move it along on the <Link to={`/shipments?status=${order.status}`}>Shipments page</Link>.
        </p>
      )}
    </>
  );
}

// Gives one delivered order more days to return. The orders service counts the
// extra days from the current last day, or from now if that has passed.
function ExtendReturnForm({ order, onStart, onDone }) {
  const [days, setDays] = useState('7');
  const [fieldError, setFieldError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    onStart();
    setError('');
    const problem = checkDays(days, EXTEND_DAYS);
    setFieldError(problem);
    if (problem) return;

    setBusy(true);
    try {
      const updated = await api(`/api/orders/admin/orders/${order.id}/extend-return`, {
        method: 'POST',
        body: { days: Number(days.trim()) },
      });
      onDone(updated, returnWindowMessage(updated.returnWindowEndsAt));
    } catch (problemFromServer) {
      setError(problemFromServer.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="action-form" onSubmit={submit} noValidate>
      <Field label="Extra days" error={fieldError} hint={`${EXTEND_DAYS.min} to ${EXTEND_DAYS.max} days`}>
        {/* The text stays as typed. Dropping a dot here would turn 2.5 into 25. */}
        <input inputMode="numeric" value={days} onChange={(event) => setDays(event.target.value)} />
      </Field>
      <ErrorMessage message={error} />
      <button type="submit" className="button" disabled={busy}>
        {busy ? 'Saving…' : 'Extend return window'}
      </button>
    </form>
  );
}

// The furthest ahead a return deadline can go. Matches MAX_AHEAD in the orders
// service's ReturnDeadlines.java.
const MAX_DEADLINE_AHEAD_MS = 365 * 24 * 60 * 60 * 1000;

// A test tool that moves one order's last day to return to any time, earlier or
// later. A time in the past closes the window at once, so staff can check what a
// customer sees without waiting days. The orders service only allows it when
// DEMO_TOOLS_ENABLED is true, and the page only shows it then.
function SetReturnDeadlineForm({ order, onStart, onDone }) {
  const [deadline, setDeadline] = useState(isoToIndiaInput(order.returnWindowEndsAt));
  // A date the box cannot read, such as 31/02, gives an empty value, so the box
  // itself is asked whether it holds one.
  const deadlineBox = useRef(null);
  const [fieldError, setFieldError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmingClose, setConfirmingClose] = useState(false);

  async function send(isoTime) {
    onStart();
    setError('');
    setBusy(true);
    try {
      const updated = await api(`/api/orders/admin/orders/${order.id}/return-deadline`, {
        method: 'POST',
        body: { returnWindowEndsAt: isoTime },
      });
      setConfirmingClose(false);
      onDone(updated, returnWindowMessage(updated.returnWindowEndsAt));
    } catch (problem) {
      setError(problem.message);
    } finally {
      setBusy(false);
    }
  }

  function submit(event) {
    event.preventDefault();
    onStart();
    const problem = checkDeadlineInput(deadline, { unreadable: deadlineBox.current.validity.badInput });
    if (problem) {
      setFieldError(problem);
      return;
    }
    const isoTime = indiaInputToIso(deadline);
    // The orders service refuses anything further ahead, with a message meant for API
    // callers. Say it in plain words here instead.
    if (new Date(isoTime).getTime() > Date.now() + MAX_DEADLINE_AHEAD_MS) {
      setFieldError('Pick a deadline within 365 days from now');
      return;
    }
    setFieldError('');
    send(isoTime);
  }

  const hint = `Right now it is ${formatDateTime(new Date().toISOString())}. The current deadline is ${formatDateTime(order.returnWindowEndsAt)}.`;

  return (
    <form className="action-form" onSubmit={submit} noValidate>
      <p className="hint">
        Moves this order's last day to return, earlier or later. A time in the past closes the window now. The customer gets
        an email.
      </p>
      <Field label="New deadline, India time" error={fieldError} hint={hint}>
        <input
          ref={deadlineBox}
          type="datetime-local"
          min={`${FIRST_YEAR}-01-01T00:00`}
          max={`${LAST_YEAR}-12-31T23:59`}
          value={deadline}
          onChange={(event) => setDeadline(event.target.value)}
        />
      </Field>
      <ErrorMessage message={error} />
      {confirmingClose ? (
        <>
          <p>
            Close the return window for order #{order.id} now? The customer can no longer ask for a return, and gets an
            email.
          </p>
          <div className="form-actions">
            <button
              type="button"
              className="button button-danger"
              disabled={busy}
              onClick={() => send(new Date().toISOString())}
            >
              {busy ? 'Closing…' : 'Yes, close it now'}
            </button>
            <button type="button" className="button button-light" onClick={() => setConfirmingClose(false)}>
              Go back
            </button>
          </div>
        </>
      ) : (
        <div className="form-actions">
          <button type="submit" className="button" disabled={busy}>
            {busy ? 'Saving…' : 'Set deadline'}
          </button>
          <button type="button" className="button button-light" onClick={() => setConfirmingClose(true)}>
            Close window now
          </button>
        </div>
      )}
    </form>
  );
}

// Every return request on the order, oldest first, so staff see earlier
// rejections before they decide on a new request.
function ReturnHistory({ order }) {
  const requests = returnRequests(order);
  if (requests.length === 0) return null;
  const rejected = rejectedCount(order);
  // The advice to read the earlier rejections only helps while a request waits
  // for a decision.
  const waiting = requests.some((request) => request.status === 'PENDING');

  return (
    <section className="panel table-scroll">
      <h2>Return requests</h2>
      {rejected > 0 && waiting && (
        <p className="hint">
          {rejected === 1 ? '1 earlier request was rejected.' : `${rejected} earlier requests were rejected.`} Read them
          before you decide.
        </p>
      )}
      <table className="stack-on-phone">
        <thead>
          <tr>
            <th>Asked</th>
            <th>Customer's reason</th>
            <th>Decision</th>
            <th>Decided</th>
            <th>Why it was rejected</th>
          </tr>
        </thead>
        <tbody>
          {requests.map((request) => (
            <tr key={request.id}>
              <td className="nowrap" data-label="Asked">{formatDateTime(request.requestedAt)}</td>
              <td className="long-text" data-label="Customer's reason">{request.reason}</td>
              <td data-label="Decision">
                <span className={`badge badge-${returnRequestTone(request.status)}`}>
                  {returnRequestStatusLabel(request.status)}
                </span>
              </td>
              <td className="nowrap" data-label="Decided">{request.decidedAt ? formatDateTime(request.decidedAt) : 'Not yet'}</td>
              <td className="long-text" data-label="Why it was rejected">{request.rejectionReason || ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

// The reasons recorded on the order, each under its own heading.
// Return reasons appear here only for older orders without a request history.
function ReasonList({ order }) {
  const hasHistory = returnRequests(order).length > 0;
  const reasons = [
    ['Why the payment failed', order.failureReason],
    ['Why it was cancelled', order.cancelReason],
    ['Why the customer is returning it', hasHistory ? null : order.returnReason],
    ['Why the return was rejected', hasHistory ? null : order.returnRejectionReason],
  ].filter(([, text]) => text);

  if (reasons.length === 0) return null;
  return (
    <dl className="reasons">
      {reasons.map(([heading, text]) => (
        <div key={heading}>
          <dt>{heading}</dt>
          <dd>{text}</dd>
        </div>
      ))}
    </dl>
  );
}

export function OrderDetailPage() {
  const { id } = useParams();
  const [order, setOrder] = useState(null);
  const [error, setError] = useState('');
  const [notFound, setNotFound] = useState(false);
  const [message, setMessage] = useState('');
  const [demoToolsEnabled, setDemoToolsEnabled] = useState(false);

  const load = useCallback(async () => {
    try {
      setOrder(await api(`/api/orders/admin/orders/${encodeURIComponent(id)}`));
      setError('');
    } catch (problem) {
      setError(problem.message);
      // An id that is not a number, such as /orders/abc, is refused as a bad request.
      setNotFound(problem.status === 404 || problem.status === 400);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  // The orders service says whether test tools are on in this environment.
  // If the settings cannot be read, the tools simply stay hidden.
  useEffect(() => {
    api('/api/orders/admin/settings')
      .then((settings) => setDemoToolsEnabled(settings.demoToolsEnabled === true))
      .catch(() => setDemoToolsEnabled(false));
  }, []);

  // Payments and refunds finish in the background, so look again until they do.
  useEffect(() => {
    if (!order) return undefined;
    if (order.status !== 'PENDING_PAYMENT' && order.refundStatus !== 'PENDING') return undefined;
    const timer = setTimeout(load, POLL_EVERY_MS);
    return () => clearTimeout(timer);
  }, [order, load]);

  if (!order && !error) return <Loading text="Loading order…" />;
  if (!order) {
    return (
      <EmptyState
        title={notFound ? 'Order not found' : 'Could not load this order'}
        actionTo="/orders"
        actionLabel="Back to all orders"
      >
        <p>
          {notFound
            ? `There is no order with the number ${id}. Check the number, or find the order in the list.`
            : error}
        </p>
      </EmptyState>
    );
  }

  const address = order.shippingAddress;

  // A green "Done" from an earlier action must not stay on screen while the next
  // attempt fails, or it reads as if that one worked too. Every form clears it
  // when staff press its button.
  function clearMessage() {
    setMessage('');
  }

  return (
    <>
      <p>
        <Link to="/orders">All orders</Link>
      </p>
      <div className="page-head">
        <div className="order-head">
          <h1>Order #{order.id}</h1>
          <StatusBadge status={order.status} />
        </div>
      </div>
      <SuccessMessage message={message} />
      <ErrorMessage message={error} />

      <div className="two-column order-columns">
        <div>
          <section className="panel">
            <h2>Next step</h2>
            <ActionButtons
              order={order}
              onStart={clearMessage}
              onDone={(updated, text) => {
                setOrder(updated);
                setMessage(text);
              }}
            />
          </section>

          <section className="panel">
            <h2>Delivery</h2>
            <DeliveryPanel order={order} />
          </section>

          <ReturnHistory order={order} />

          {order.status === 'DELIVERED' && demoToolsEnabled && (
            <section className="panel">
              <h2>
                Set return deadline <span className="badge badge-waiting">Test tool</span>
              </h2>
              <SetReturnDeadlineForm
                // A new key resets the box to the server's deadline after every change.
                key={order.returnWindowEndsAt}
                order={order}
                onStart={clearMessage}
                onDone={(updated, text) => {
                  setOrder(updated);
                  setMessage(text);
                }}
              />
            </section>
          )}

          {/* Any delivered order, including one whose return was rejected, can get more days. */}
          {order.status === 'DELIVERED' && (
            <section className="panel">
              <h2>Extend return window</h2>
              <ExtendReturnForm
                order={order}
                onStart={clearMessage}
                onDone={(updated, text) => {
                  setOrder(updated);
                  setMessage(text);
                }}
              />
            </section>
          )}

          <section className="panel table-scroll">
            <h2>Items</h2>
            <table className="stack-on-phone">
              <thead>
                <tr>
                  <th>Product</th>
                  <th className="number">Qty</th>
                  <th className="number">Unit price</th>
                  <th className="number">Line total</th>
                </tr>
              </thead>
              <tbody>
                {order.items.map((item) => (
                  <tr key={item.productId}>
                    <td className="long-text" data-label="Product">
                      {item.name}
                      <div className="muted small mono">{item.productId}</div>
                    </td>
                    <td className="number" data-label="Qty">{item.quantity}</td>
                    <td className="number" data-label="Unit price">{formatRupees(item.unitPricePaise)}</td>
                    <td className="number" data-label="Line total">{formatRupees(item.lineTotalPaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className="panel">
            <h2>History</h2>
            <ol className="timeline">
              {timelineSteps(order).map((step, index) => (
                <li
                  // A label can repeat, such as two return requests, so the position is part of the key.
                  key={`${index}-${step.label}`}
                  className={`timeline-step${step.done ? ' timeline-done' : ''}${step.tone ? ` timeline-${step.tone}` : ''}`}
                >
                  <span className="timeline-dot" aria-hidden="true" />
                  <span className="timeline-label">{step.label}</span>
                  {step.at && <span className="timeline-time">{formatDateTime(step.at)}</span>}
                </li>
              ))}
            </ol>
            <ReasonList order={order} />
          </section>
        </div>

        <aside>
          <section className="summary-box">
            <h2>Customer</h2>
            <p>
              <strong>{order.customerName}</strong>
              <br />
              {order.customerEmail}
              <br />
              <span className="muted small">User id {order.userId}</span>
            </p>
            <h3>Ship to</h3>
            <address className="address-text">
              {address.fullName}
              <br />
              {address.line1}
              {address.line2 ? `, ${address.line2}` : ''}
              <br />
              {address.city}, {address.state} {address.pincode}
              <br />
              Phone {address.phone}
            </address>
          </section>
          <section className="summary-box">
            <h2>Money</h2>
            <dl className="summary">
              <dt>Items</dt>
              <dd>{formatRupees(order.subtotalPaise)}</dd>
              <dt>Shipping</dt>
              <dd>{order.shippingPaise === 0 ? 'Free' : formatRupees(order.shippingPaise)}</dd>
              <dt className="summary-total">Total</dt>
              <dd className="summary-total">{formatRupees(order.totalPaise)}</dd>
            </dl>
            <p className="hint">Includes GST of {formatRupees(order.gstIncludedPaise)}.</p>
            {order.payment ? (
              <p>
                {order.payment.cardBrand} ending {order.payment.cardLast4}
                <br />
                <span className="muted small mono">{order.payment.paymentId}</span>
              </p>
            ) : (
              <p className="muted">No payment recorded.</p>
            )}
            <p>
              Refund status is <strong>{refundStatusLabel(order.refundStatus)}</strong>
            </p>
          </section>
        </aside>
      </div>
    </>
  );
}
