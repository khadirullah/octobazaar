// Labels, filters and checks for the Reviews page. The reviews service checks
// every hide and unhide again, so this only drives the page.

import { readPage } from './navigation.js';

export const REVIEW_STATUS_LABELS = {
  VISIBLE: 'Visible',
  HIDDEN: 'Hidden',
};

export const HIDE_REASON_LIMITS = { min: 3, max: 200 };

export function reviewStatusLabel(status) {
  return REVIEW_STATUS_LABELS[status] || status;
}

// The same colour groups as the order badges.
export function reviewStatusTone(status) {
  if (status === 'VISIBLE') return 'good';
  if (status === 'HIDDEN') return 'bad';
  return 'neutral';
}

// "4 stars out of 5", for screen readers.
export function starsLabel(rating) {
  return `${rating} ${rating === 1 ? 'star' : 'stars'} out of 5`;
}

// The query string for the list. Empty filters are left out, so the service
// returns every review.
export function reviewListQuery({ status, rating, page }) {
  const params = new URLSearchParams({ page: String(page || 1), pageSize: '20' });
  if (status) params.set('status', status);
  if (rating) params.set('rating', String(rating));
  return params.toString();
}

// Reads the filters from the page address, ignoring values the service would
// refuse, such as 2.5 stars from an old or hand edited link.
export function readFilters(searchParams) {
  const status = searchParams.get('status') || '';
  const rating = searchParams.get('rating') || '';
  return {
    status: REVIEW_STATUS_LABELS[status] ? status : '',
    rating: /^[1-5]$/.test(rating) ? Number(rating) : 0,
    page: readPage(searchParams),
  };
}

// Counts characters the way the service does, after dropping the spaces at the ends.
export function checkHideReason(reason) {
  const length = [...(reason || '').trim()].length;
  if (length < HIDE_REASON_LIMITS.min) {
    return `Say why in at least ${HIDE_REASON_LIMITS.min} characters, so the customer and other staff know`;
  }
  if (length > HIDE_REASON_LIMITS.max) return `Keep the reason to ${HIDE_REASON_LIMITS.max} characters or fewer`;
  return '';
}
