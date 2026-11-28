import { readPage } from './navigation.js';
import { returnRequests } from './returns.js';

export const ORDER_STATUS_LABELS = {
  PENDING_PAYMENT: 'Waiting for payment',
  PAID: 'Paid',
  SHIPPED: 'Shipped',
  OUT_FOR_DELIVERY: 'Out for delivery',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
  PAYMENT_FAILED: 'Payment failed',
  RETURN_REQUESTED: 'Return requested',
  RETURNED: 'Returned',
};

export const REFUND_STATUS_LABELS = {
  NONE: 'No refund',
  PENDING: 'Refund in progress',
  REFUNDED: 'Refunded',
};

export function orderStatusLabel(status) {
  return ORDER_STATUS_LABELS[status] || status;
}

export function refundStatusLabel(status) {
  return REFUND_STATUS_LABELS[status] || status;
}

// Reads the Orders filters from the page address. A status the list does not
// know, such as one from an old or hand edited link, is ignored, so the page
// shows every order instead of the service's message.
export function readOrderFilters(searchParams) {
  const status = searchParams.get('status') || '';
  return {
    status: ORDER_STATUS_LABELS[status] ? status : '',
    page: readPage(searchParams),
  };
}

// A colour group for the status badge: good, bad, waiting, transit or neutral.
// Transit is a parcel on the road today, so it gets a colour of its own.
export function statusTone(status) {
  switch (status) {
    case 'PAID':
    case 'SHIPPED':
    case 'DELIVERED':
      return 'good';
    case 'CANCELLED':
    case 'PAYMENT_FAILED':
    case 'RETURNED':
      return 'bad';
    case 'PENDING_PAYMENT':
    case 'RETURN_REQUESTED':
      return 'waiting';
    case 'OUT_FOR_DELIVERY':
      return 'transit';
    default:
      return 'neutral';
  }
}

// The steps shown on the order page, oldest first.
//
// A normal order shows the five main steps, with the ones still ahead marked
// as not done. An order that left the normal path, such as a cancel or a
// return, shows what really happened instead.
export function timelineSteps(order) {
  const steps = [{ label: 'Order placed', at: order.createdAt, done: true }];

  if (order.status === 'PAYMENT_FAILED') {
    steps.push({ label: 'Payment failed', at: order.cancelledAt, done: true, tone: 'bad' });
    return steps;
  }

  steps.push({ label: 'Paid', at: order.paidAt, done: Boolean(order.paidAt) });

  if (order.status === 'CANCELLED') {
    steps.push({ label: 'Cancelled', at: order.cancelledAt, done: true, tone: 'bad' });
  } else {
    steps.push({ label: 'Shipped', at: order.shippedAt, done: Boolean(order.shippedAt) });
    steps.push({ label: 'Out for delivery', at: order.outForDeliveryAt, done: Boolean(order.outForDeliveryAt) });
    steps.push({ label: 'Delivered', at: order.deliveredAt, done: Boolean(order.deliveredAt) });
  }

  const requests = returnRequests(order);
  if (requests.length > 0) {
    // A customer can ask again after a rejection, so every request gets its own steps.
    for (const request of requests) {
      steps.push({ label: 'Return requested', at: request.requestedAt, done: true });
      if (request.status === 'REJECTED') {
        steps.push({ label: 'Return rejected', at: request.decidedAt, done: true, tone: 'bad' });
      }
    }
  } else {
    if (order.returnRequestedAt) {
      steps.push({ label: 'Return requested', at: order.returnRequestedAt, done: true });
    }
    if (order.returnRejectionReason && order.status === 'DELIVERED') {
      steps.push({ label: 'Return rejected', at: null, done: true, tone: 'bad' });
    }
  }
  if (order.returnedAt) {
    steps.push({ label: 'Returned', at: order.returnedAt, done: true });
  }
  if (order.refundStatus === 'PENDING') {
    steps.push({ label: 'Refund in progress', at: null, done: false });
  }
  if (order.refundedAt) {
    steps.push({ label: 'Refunded', at: order.refundedAt, done: true, tone: 'good' });
  }

  return steps;
}

const dateTime = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'Asia/Kolkata',
});

const dateOnly = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'Asia/Kolkata',
});

// The parts of a date are joined with spaces that never break a line, so a
// date in a narrow column stays whole instead of ending "29 Nov 2026," on one
// line and "9:11 pm" on the next.
function keepOnOneLine(text) {
  return text.replace(/\s/g, '\u00a0');
}

export function formatDateTime(isoText) {
  return isoText ? keepOnOneLine(dateTime.format(new Date(isoText))) : '';
}

export function formatDate(isoText) {
  return isoText ? keepOnOneLine(dateOnly.format(new Date(isoText))) : '';
}

// The line staff see after the return deadline moves. A deadline in the past
// means the window is already closed, so it must not say "now ends".
export function returnWindowMessage(endsAtIso, now = Date.now()) {
  const when = formatDateTime(endsAtIso);
  if (new Date(endsAtIso).getTime() <= now) {
    return `Done. The return window closed on ${when}. The customer gets an email.`;
  }
  return `Done. The return window now ends ${when}. The customer gets an email.`;
}
