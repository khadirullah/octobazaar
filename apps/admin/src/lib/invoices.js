// Labels, filters and the download for the Invoices page. The invoices service
// checks every filter again, so these only drive the page.

import { ApiError, endRefusedSession, errorMessageFor, readToken } from './api.js';
import { readPage } from './navigation.js';

export const DOCUMENT_KIND_LABELS = {
  INVOICE: 'Invoice',
  CREDIT_NOTE: 'Credit note',
};

export function documentLabel(kind) {
  return DOCUMENT_KIND_LABELS[kind] || kind;
}

// The same colour groups as the order badges. A credit note means money went back.
export function documentTone(kind) {
  if (kind === 'INVOICE') return 'good';
  if (kind === 'CREDIT_NOTE') return 'bad';
  return 'neutral';
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ORDER_ID = /^[1-9]\d{0,17}$/;

// True for a yyyy-mm-dd date that is on the calendar. 2026-02-31 and
// 2026-13-45 have the right shape but are not.
export function isRealDate(text) {
  if (!DATE.test(text || '')) return false;
  const [year, month, day] = text.split('-').map(Number);
  // setUTCFullYear takes the year as written, and rolls 31 February into March.
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

// Reads the filters from the page address, leaving out values the service would
// refuse, such as a date that does not exist from an old or hand edited link.
export function readFilters(searchParams) {
  const kind = searchParams.get('kind') || '';
  let from = searchParams.get('from') || '';
  let to = searchParams.get('to') || '';
  const orderId = (searchParams.get('orderId') || '').trim();
  if (!isRealDate(from)) from = '';
  if (!isRealDate(to)) to = '';
  // Dates the wrong way round give no list at all, so both are dropped.
  if (from && to && from > to) {
    from = '';
    to = '';
  }
  return {
    kind: DOCUMENT_KIND_LABELS[kind] ? kind : '',
    from,
    to,
    orderId: ORDER_ID.test(orderId) ? orderId : '',
    page: readPage(searchParams),
  };
}

// The query string for the list. Empty filters are left out, so the service
// returns every document.
export function documentListQuery({ kind, from, to, orderId, page }) {
  const params = new URLSearchParams({ page: String(page || 1), pageSize: '20' });
  if (kind) params.set('kind', kind);
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  if (orderId) params.set('orderId', orderId);
  return params.toString();
}

// The first day the date filters take. The shop issued nothing before it, so an
// earlier date is a typo. A fifth year digit typed into a date box can turn 2026
// into 0261, for example.
export const EARLIEST_DATE = '2000-01-01';

// One message for the filter form, or '' when the filters are fine.
// `fromUnfinished` and `toUnfinished` say a date box holds a date it cannot
// read, such as 28/11/yyyy typed only in part or 31/02/2026, which does not
// exist. The box then reports an empty value, so without them the filter would
// be dropped while the box still shows a date. The browser gives the same answer
// for both cases, so one message covers both.
export function checkFilters({ from, to, orderId, fromUnfinished = false, toUnfinished = false }) {
  const order = (orderId || '').trim().replace(/^#/, '');
  if (order && !ORDER_ID.test(order)) return 'The order number is a whole number, such as 42';
  if (fromUnfinished) return unreadableDateMessage('Issued from');
  if (toUnfinished) return unreadableDateMessage('Issued to');
  // A date box lets a year of five or more digits through, such as 82026. Refuse it
  // here, or the list would quietly ignore the date and show every document.
  if ((from && !DATE.test(from)) || (to && !DATE.test(to))) {
    return 'Type each date as dd/mm/yyyy, with a four digit year';
  }
  // Both are yyyy-mm-dd with a four digit year by now, so plain text order is date order.
  if ((from && from < EARLIEST_DATE) || (to && to < EARLIEST_DATE)) {
    return 'Pick dates in the year 2000 or later. Check the year for a typo.';
  }
  if (from && to && from > to) return 'The first day must be on or before the last day';
  return '';
}

function unreadableDateMessage(boxName) {
  return `The "${boxName}" date does not exist or is not finished. Type a real date as dd/mm/yyyy, or clear it.`;
}

// "27.6 KB", for the size of a PDF.
export function formatSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// The file name from a Content-Disposition header such as
// attachment; filename="INV-2026-000042.pdf". Anything odd falls back.
export function fileNameFromDisposition(header, fallback) {
  const match = /filename="?([^";]+)"?/i.exec(header || '');
  const name = match ? match[1].trim() : '';
  return /^[\w.-]+\.pdf$/.test(name) ? name : fallback;
}

// A plain link cannot send the login token, so the PDF is fetched with it,
// then handed to the browser as a download.
export async function downloadDocument(url, fallbackName) {
  // The service writes its errors as JSON. Asking for a PDF only would turn
  // every error, a refused login too, into a 406 with no message.
  const headers = { Accept: 'application/pdf, application/json' };
  const token = readToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  let response;
  try {
    response = await fetch(url, { headers });
  } catch {
    throw new ApiError('Could not reach the server. Check your connection and try again.', 0, null);
  }
  // The same as every other request. A refused token ends the session and
  // opens the login page, with no error on this page first.
  if (response.status === 401 && token) {
    return endRefusedSession();
  }
  if (!response.ok) {
    let body = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    throw new ApiError(errorMessageFor(response.status, body), response.status, body);
  }

  const blob = await response.blob();
  const name = fileNameFromDisposition(response.headers.get('Content-Disposition'), fallbackName);
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Give the browser a moment to start the download before the address goes away.
  setTimeout(() => URL.revokeObjectURL(objectUrl), 10000);
  return name;
}
