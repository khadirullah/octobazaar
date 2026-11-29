// Helpers for invoices and credit notes: labels, which documents an order
// should have by now, and downloading a PDF with the login token.

import { ApiError, endRefusedSession, errorMessageFor, readToken } from './api.js';

export const DOCUMENT_LABELS = {
  INVOICE: 'Invoice',
  CREDIT_NOTE: 'Credit note',
};

export function documentLabel(kind) {
  return DOCUMENT_LABELS[kind] || kind;
}

// "Download invoice" or "Download credit note".
export function downloadLabel(kind) {
  return `Download ${documentLabel(kind).toLowerCase()}`;
}

// The documents an order should have. A paid order has an invoice, and a
// refunded one also has a credit note. An order that was never paid has none.
export function expectedKinds(order) {
  if (!order || !order.paidAt) return [];
  const kinds = ['INVOICE'];
  if (order.refundStatus === 'REFUNDED') kinds.push('CREDIT_NOTE');
  return kinds;
}

// The invoices service makes each document a moment after the order changes,
// when it reads the event from Kafka. These are the kinds the order should
// have that have not arrived yet.
export function missingKinds(order, documents) {
  const have = new Set((documents || []).map((document) => document.kind));
  return expectedKinds(order).filter((kind) => !have.has(kind));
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
    throw new ApiError('Could not reach the shop. Check your connection and try again.', 0, null);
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
