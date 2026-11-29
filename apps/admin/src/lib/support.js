// Labels, filters and checks for the Support pages. The support service
// checks every reply and status change again, so this only drives the pages.

import { readPage } from './navigation.js';

export const TICKET_STATUS_LABELS = {
  OPEN: 'Needs a reply',
  ANSWERED: 'Answered',
  CLOSED: 'Closed',
};

export const CATEGORY_LABELS = {
  order: 'Order',
  payment: 'Payment',
  delivery: 'Delivery',
  return: 'Return or refund',
  account: 'Account',
  other: 'Other',
};

export const REPLY_LIMITS = { min: 2, max: 4000 };

export function ticketStatusLabel(status) {
  return TICKET_STATUS_LABELS[status] || status;
}

export function categoryLabel(category) {
  return CATEGORY_LABELS[category] || category;
}

// The same colour groups as the order badges. A ticket that needs a reply is
// waiting on staff, so it gets the waiting colour.
export function ticketStatusTone(status) {
  if (status === 'OPEN') return 'waiting';
  if (status === 'ANSWERED') return 'good';
  return 'neutral';
}

// Reads the filters from the page address, ignoring values the service would refuse.
export function readFilters(searchParams) {
  const status = searchParams.get('status') || '';
  const category = searchParams.get('category') || '';
  return {
    status: TICKET_STATUS_LABELS[status] ? status : '',
    category: CATEGORY_LABELS[category] ? category : '',
    page: readPage(searchParams),
  };
}

// The query string for the inbox. Empty filters are left out, so the service
// returns every ticket.
export function ticketListQuery({ status, category, page }) {
  const params = new URLSearchParams({ page: String(page || 1), pageSize: '20' });
  if (status) params.set('status', status);
  if (category) params.set('category', category);
  return params.toString();
}

// The status buttons above the inbox, each with its count from /admin/stats.
// The counts are null until the stats arrive.
export function statusTabs(stats) {
  return [
    { value: '', label: 'All', count: stats ? stats.total : null },
    { value: 'OPEN', label: TICKET_STATUS_LABELS.OPEN, count: stats ? stats.open : null },
    { value: 'ANSWERED', label: TICKET_STATUS_LABELS.ANSWERED, count: stats ? stats.answered : null },
    { value: 'CLOSED', label: TICKET_STATUS_LABELS.CLOSED, count: stats ? stats.closed : null },
  ];
}

// Counts characters the way the service does, after dropping the spaces at the ends.
export function checkReply(text) {
  const length = [...(text || '').trim()].length;
  if (length < REPLY_LIMITS.min) return `Write a reply of at least ${REPLY_LIMITS.min} characters`;
  if (length > REPLY_LIMITS.max) return `A reply can be ${REPLY_LIMITS.max} characters at most`;
  return '';
}

// "5 minutes ago", "3 hours ago" or "2 days ago", so staff see at a glance
// how long a customer has waited.
export function timeAgo(isoText, now = Date.now()) {
  if (!isoText) return '';
  const seconds = Math.max(0, Math.floor((now - new Date(isoText).getTime()) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return minutes === 1 ? '1 minute ago' : `${minutes} minutes ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? '1 day ago' : `${days} days ago`;
}

// "Customer wrote 3 hours ago" or "Staff wrote just now".
export function lastMessageText(ticket, now = Date.now()) {
  const who = ticket.lastMessageFrom === 'staff' ? 'Staff' : 'Customer';
  return `${who} wrote ${timeAgo(ticket.lastMessageAt, now)}`;
}
