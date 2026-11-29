// Helpers for help tickets: labels, the form checks, and the line that tells
// the customer what happens next. The support service checks everything
// again, so the form checks only save a round trip.

import { charCount } from './reviews.js';
import { formatDate, formatDateTime } from './status.js';

export const TICKET_LIMITS = {
  subjectMin: 3,
  subjectMax: 120,
  messageMin: 2,
  messageMax: 4000,
};

// Days after a close in which a reply opens the ticket again. The support service decides.
export const REOPEN_DAYS = 14;

export const CATEGORY_LABELS = {
  order: 'An order',
  payment: 'A payment',
  delivery: 'A delivery',
  return: 'A return or refund',
  account: 'My account',
  other: 'Something else',
};

export const TICKET_STATUS_LABELS = {
  OPEN: 'Waiting for support',
  ANSWERED: 'Support replied',
  CLOSED: 'Closed',
};

export function categoryLabel(category) {
  return CATEGORY_LABELS[category] || category;
}

export function ticketStatusLabel(status) {
  return TICKET_STATUS_LABELS[status] || status;
}

// The same colour groups as the order badges. A reply from support is news
// for the customer, so it gets the blue of a parcel on its way.
export function ticketStatusTone(status) {
  if (status === 'OPEN') return 'waiting';
  if (status === 'ANSWERED') return 'transit';
  return 'neutral';
}

const ORDER_ID = /^[1-9]\d{0,18}$/;

// The order number from a link such as /help/new?orderId=42, or '' when it
// is missing or not a number.
export function orderIdFrom(searchParams) {
  const value = (searchParams.get('orderId') || '').trim();
  return ORDER_ID.test(value) ? value : '';
}

export function helpPathForOrder(orderId) {
  return `/help/new?orderId=${encodeURIComponent(orderId)}`;
}

function lengthProblem(text, min, max, name) {
  const count = charCount(text);
  if (count < min) return `Write at least ${min} characters`;
  if (count > max) return `${name} can be ${max} characters at most`;
  return '';
}

// One message per field, or an empty object when the form is fine.
export function checkNewTicket({ subject, category, orderId, message }) {
  const problems = {};
  const subjectProblem = lengthProblem(subject, TICKET_LIMITS.subjectMin, TICKET_LIMITS.subjectMax, 'The subject');
  if (subjectProblem) problems.subject = subjectProblem;
  else if (/[\r\n]/.test(subject)) problems.subject = 'Keep the subject on one line';
  if (!CATEGORY_LABELS[category]) problems.category = 'Pick what your question is about';
  if (orderId && !ORDER_ID.test(String(orderId))) problems.orderId = 'Pick one of your orders';
  const messageProblem = lengthProblem(message, TICKET_LIMITS.messageMin, TICKET_LIMITS.messageMax, 'The message');
  if (messageProblem) problems.message = messageProblem;
  return problems;
}

export function checkReply(text) {
  return lengthProblem(text, TICKET_LIMITS.messageMin, TICKET_LIMITS.messageMax, 'The message');
}

// "12 of 4000 characters", with a nudge when the text is too short or too long.
export function messageCountText(text, max = TICKET_LIMITS.messageMax) {
  const count = charCount(text);
  return count > max ? `${count} of ${max} characters, ${count - max} too many` : `${count} of ${max} characters`;
}

// The line above the reply box, saying what happens next.
export function nextStepText(ticket) {
  if (ticket.status === 'OPEN') {
    return 'Our support team will reply here and by email. You can add more details below.';
  }
  if (ticket.status === 'ANSWERED') {
    return 'Support replied. If you need more help, reply below.';
  }
  if (ticket.canReply) {
    // With the time, because the window closes at that minute, not at the end of the day.
    return `This ticket is closed. Reply by ${formatDateTime(ticket.reopenUntil)} to open it again.`;
  }
  return `This ticket closed on ${formatDate(ticket.closedAt)}. To ask again, open a new ticket.`;
}

// "Order #42, 28 Nov 2026, Zentro Nova 5G and 1 more", for the order picker.
export function orderChoiceText(order) {
  const names = (order.items || []).map((item) => item.name);
  const what = names.length > 1 ? `${names[0]} and ${names.length - 1} more` : names[0] || '';
  return [`Order #${order.id}`, formatDate(order.createdAt), what].filter(Boolean).join(', ');
}

export function messageCountLabel(count) {
  return count === 1 ? '1 message' : `${count} messages`;
}
