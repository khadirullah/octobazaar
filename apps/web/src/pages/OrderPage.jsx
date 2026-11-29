import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { AddressText } from '../components/AddressForm.jsx';
import { ErrorMessage, Field, Loading, StatusBadge, SuccessMessage } from '../components/common.jsx';
import { OrderDocuments } from '../components/Invoices.jsx';
import { OrderReviews } from '../components/Reviews.jsx';
import { api } from '../lib/api.js';
import { useCart } from '../lib/cart.jsx';
import { formatRupees } from '../lib/money.js';
import { quoteAtSentenceEnd } from '../lib/quotes.js';
import {
  formatDeadline,
  returnLeadText,
  timeLeftText,
  returnRequestStatusLabel,
  returnRequestTone,
  returnRequests,
  returnWindow,
  msUntilNextCheck,
} from '../lib/returns.js';
import { formatDate, formatDateTime, refundStatusLabel, timelineSteps } from '../lib/status.js';
import { helpPathForOrder } from '../lib/support.js';

const POLL_EVERY_MS = 2000;

// The order changes on its own while payments and refunds run in the
// background, so the page asks again until nothing is left in progress.
function stillChanging(order) {
  return order.status === 'PENDING_PAYMENT' || order.refundStatus === 'PENDING';
}

function Timeline({ order }) {
  return (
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
  );
}

// Where the parcel is, once it has left the warehouse.
function DeliveryDetails({ order }) {
  if (!order.trackingNumber) return null;
  return (
    <p className="delivery-details">
      Sent with <strong>{order.courier}</strong>, tracking number <span className="mono">{order.trackingNumber}</span>
    </p>
  );
}

// Draws the page again when the return window closes, so a page left open past
// the deadline drops the Return button instead of offering a return the shop refuses.
function useRedrawWhenReturnsClose(order) {
  const [checkedAt, setCheckedAt] = useState(() => Date.now());
  const endsAt = order.returnWindowEndsAt;
  const open = returnWindow(order).state === 'open';

  useEffect(() => {
    if (!open) return undefined;
    const timer = setTimeout(() => setCheckedAt(Date.now()), msUntilNextCheck(endsAt));
    return () => clearTimeout(timer);
  }, [open, endsAt, checkedAt]);
}

// The return part of the order page. While the window is open it says how long
// is left and offers the form, again after a rejection. While the shop reviews
// a request the form stays hidden. After the window closes it says when, with no button.
function ReturnSection({ order, onDone, onRefused }) {
  useRedrawWhenReturnsClose(order);
  const returns = returnWindow(order);

  if (returns.state === 'open') {
    return (
      <div className="return-section">
        <p>
          {returnLeadText(returns.askAgain)} <strong>{formatDeadline(returns.endsAt)}</strong>,{' '}
          {timeLeftText(returns.endsAt)}.
        </p>
        <ReturnForm order={order} onDone={onDone} onRefused={onRefused} />
      </div>
    );
  }

  if (returns.state === 'reviewing') {
    return <p className="muted">We are reviewing your return request. We will email you once it is decided.</p>;
  }

  if (returns.state === 'closed') {
    return <p className="muted">The return window closed on {formatDeadline(returns.endsAt)}.</p>;
  }

  return null;
}

// Every return request on the order, oldest first, with the shop's answer.
function ReturnHistory({ order }) {
  const requests = returnRequests(order);
  if (requests.length === 0) return null;

  return (
    <section className="panel">
      <h2>Return requests</h2>
      <ol className="return-history">
        {requests.map((request) => (
          <li key={request.id} className="return-request">
            <div className="return-request-head">
              <span className={`badge badge-${returnRequestTone(request.status)}`}>
                {returnRequestStatusLabel(request.status)}
              </span>
              <span className="muted">Asked on {formatDateTime(request.requestedAt)}</span>
            </div>
            <p>Your reason was "{request.reason}".</p>
            {request.status === 'REJECTED' && request.rejectionReason && (
              <p>We did not approve it because {quoteAtSentenceEnd(request.rejectionReason)}</p>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

function CancelForm({ orderId, onDone }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const updated = await api(`/api/orders/${orderId}/cancel`, {
        method: 'POST',
        body: { reason: reason.trim() || 'Cancelled by customer' },
      });
      onDone(updated, 'Your order is cancelled. The refund is on its way.');
    } catch (problem) {
      setError(problem.message);
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button type="button" className="button button-danger" onClick={() => setOpen(true)}>
        Cancel order
      </button>
    );
  }

  return (
    <form className="action-form" onSubmit={submit}>
      <Field label="Why are you cancelling? (optional)">
        <input value={reason} onChange={(event) => setReason(event.target.value)} maxLength={200} />
      </Field>
      <ErrorMessage message={error} />
      <div className="form-actions">
        <button type="submit" className="button button-danger" disabled={busy}>
          {busy ? 'Cancelling…' : 'Yes, cancel it'}
        </button>
        <button type="button" className="button button-light" onClick={() => setOpen(false)}>
          Keep the order
        </button>
      </div>
    </form>
  );
}

function ReturnForm({ order, onDone, onRefused }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setError('');
    if (reason.trim().length < 3) {
      setError('Tell us why you are returning it');
      return;
    }
    setBusy(true);
    try {
      const updated = await api(`/api/orders/${order.id}/return`, {
        method: 'POST',
        body: { reason: reason.trim() },
      });
      onDone(updated, 'We got your return request. We will email you once it is reviewed.');
    } catch (problem) {
      setError(problem.message);
      // The shop may have refused because the window closed since the page loaded,
      // a moment before the page's own timer. Load the order again, so the page
      // says when it closed, with the date and the time, instead of offering the form.
      onRefused();
    } finally {
      setBusy(false);
    }
  }

  // The form stays mounted while it is folded away, so an error from the last try
  // would come back with it. Clear it, so the form opens clean the next time.
  function close() {
    setOpen(false);
    setError('');
  }

  if (!open) {
    return (
      <button type="button" className="button button-light" onClick={() => setOpen(true)}>
        Return items
      </button>
    );
  }

  return (
    <form className="action-form" onSubmit={submit}>
      <Field label="Why are you returning it?">
        <textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={3} maxLength={500} />
      </Field>
      <ErrorMessage message={error} />
      <div className="form-actions">
        <button type="submit" className="button" disabled={busy}>
          {busy ? 'Sending…' : 'Request return'}
        </button>
        <button type="button" className="button button-light" onClick={close}>
          Never mind
        </button>
      </div>
    </form>
  );
}

export function OrderPage() {
  const { id } = useParams();
  const [order, setOrder] = useState(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const messageRef = useRef(null);
  const { refresh: refreshCart, refreshWhenPaymentSettles } = useCart();

  const load = useCallback(async () => {
    try {
      setOrder(await api(`/api/orders/${encodeURIComponent(id)}`));
      setError('');
    } catch (problem) {
      setError(problem.message);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  // Checkout empties the cart when it places the order, and a declined card puts
  // the items back a moment later. The header count catches up only once the
  // payment has an answer, so it does not drop to nothing and then come back. A
  // paid order ends with an empty cart, a failed one with the items back.
  const paymentPending = order?.status === 'PENDING_PAYMENT';
  const paymentSettled = order !== null && !paymentPending;
  useEffect(() => {
    if (paymentSettled) refreshCart();
  }, [paymentSettled, refreshCart]);

  // A shopper who leaves before the payment has an answer would keep the count
  // from before checkout. Refreshing on the way out is too early, because a
  // declined card puts the items back a moment later. The cart keeps following
  // the order after this page is gone and refreshes once the answer comes.
  const paymentPendingRef = useRef(false);
  useEffect(() => {
    paymentPendingRef.current = paymentPending;
  }, [paymentPending]);
  useEffect(() => {
    return () => {
      if (paymentPendingRef.current) refreshWhenPaymentSettles(id);
    };
  }, [id, refreshWhenPaymentSettles]);

  useEffect(() => {
    if (!order || !stillChanging(order)) return undefined;
    const timer = setTimeout(load, POLL_EVERY_MS);
    return () => clearTimeout(timer);
  }, [order, load]);

  function afterAction(updated, text) {
    setOrder(updated);
    setMessage(text);
  }

  // The buttons sit lower on the page than the message, and the form closes when it
  // is done, so bring the message into view or the customer never sees it. A layout
  // effect scrolls before the browser draws, so the shorter page never shows at the
  // old scroll position.
  useLayoutEffect(() => {
    if (message) messageRef.current?.scrollIntoView({ block: 'nearest' });
  }, [message]);

  if (!order && error) {
    return (
      <>
        <ErrorMessage message={error} />
        <Link to="/orders">Back to your orders</Link>
      </>
    );
  }
  if (!order) return <Loading text="Loading your order…" />;

  return (
    <>
      <p>
        <Link to="/orders">All orders</Link>
      </p>
      <div className="order-head">
        <h1>Order #{order.id}</h1>
        <StatusBadge status={order.status} />
      </div>
      <p className="muted">Placed {formatDateTime(order.createdAt)}</p>

      {order.status === 'PENDING_PAYMENT' && (
        <p className="alert alert-info" role="status">
          Confirming your payment. This page updates by itself.
        </p>
      )}
      {order.status === 'PAYMENT_FAILED' && (
        <p className="alert alert-error">
          The payment did not go through.
          {order.failureReason ? ` The reason was ${quoteAtSentenceEnd(order.failureReason)}` : ''} No money
          was taken. Your items are back in your cart, so you can <Link to="/cart">check out again</Link> with another
          card.
        </p>
      )}
      {order.cancelReason && order.status === 'CANCELLED' && (
        <p className="alert alert-info">
          This order was cancelled. The reason given was {quoteAtSentenceEnd(order.cancelReason)}
        </p>
      )}
      <div ref={messageRef}>
        <SuccessMessage message={message} />
      </div>
      <ErrorMessage message={error} />

      <div className="two-column">
        <div>
          <section className="panel">
            <h2>Progress</h2>
            <Timeline order={order} />
            <DeliveryDetails order={order} />
          </section>

          <section className="panel">
            <h2>Items</h2>
            <ul className="summary-items">
              {order.items.map((item) => (
                <li key={item.productId}>
                  <span>
                    <Link to={`/products/${encodeURIComponent(item.productId)}`}>{item.name}</Link> × {item.quantity}
                  </span>
                  <span>{formatRupees(item.lineTotalPaise)}</span>
                </li>
              ))}
            </ul>
          </section>

          {/* Only customers who received a product can review it. */}
          {order.deliveredAt && <OrderReviews order={order} />}

          {(order.canCancel || returnWindow(order).state !== 'none') && (
            <section className="panel">
              <h2>Need to change something?</h2>
              {order.canCancel && <CancelForm orderId={order.id} onDone={afterAction} />}
              <ReturnSection order={order} onDone={afterAction} onRefused={load} />
            </section>
          )}

          <ReturnHistory order={order} />
        </div>

        <aside>
          <section className="summary-box">
            <h2>Price details</h2>
            <dl className="summary">
              <dt>Items</dt>
              <dd>{formatRupees(order.subtotalPaise)}</dd>
              <dt>Shipping</dt>
              <dd>{order.shippingPaise === 0 ? 'Free' : formatRupees(order.shippingPaise)}</dd>
              <dt className="summary-total">Total</dt>
              <dd className="summary-total">{formatRupees(order.totalPaise)}</dd>
            </dl>
            <p className="hint">Includes GST of {formatRupees(order.gstIncludedPaise)}.</p>
            {order.payment && (
              <p>
                Paid with {order.payment.cardBrand} ending {order.payment.cardLast4}
              </p>
            )}
            {order.refundStatus !== 'NONE' && (
              <p>
                Refund status is <strong>{refundStatusLabel(order.refundStatus)}</strong>
                {order.refundedAt && ` on ${formatDate(order.refundedAt)}`}
              </p>
            )}
          </section>
          <OrderDocuments order={order} />
          <section className="summary-box">
            <h2>Delivery address</h2>
            <AddressText address={order.shippingAddress} />
          </section>
          <section className="summary-box" aria-labelledby="order-help-heading">
            <h2 id="order-help-heading">Need help?</h2>
            <p>Ask our support team about this order. We reply on your Help page and by email.</p>
            <Link className="button button-light" to={helpPathForOrder(order.id)}>
              Get help with this order
            </Link>
          </section>
        </aside>
      </div>
    </>
  );
}
