import { afterEach, describe, expect, it, vi } from 'vitest';
import { setUnauthorizedHandler } from './api.js';
import {
  documentLabel,
  downloadDocument,
  downloadLabel,
  expectedKinds,
  fileNameFromDisposition,
  missingKinds,
} from './invoices.js';

const paid = { paidAt: '2026-11-28T10:15:00Z', refundStatus: 'NONE' };
const refunded = { paidAt: '2026-11-28T10:15:00Z', refundStatus: 'REFUNDED' };

describe('labels', () => {
  it('names each kind and its button', () => {
    expect(documentLabel('INVOICE')).toBe('Invoice');
    expect(documentLabel('CREDIT_NOTE')).toBe('Credit note');
    expect(downloadLabel('INVOICE')).toBe('Download invoice');
    expect(downloadLabel('CREDIT_NOTE')).toBe('Download credit note');
    expect(documentLabel('SOMETHING')).toBe('SOMETHING');
  });
});

describe('expectedKinds', () => {
  it('expects nothing before the order is paid', () => {
    expect(expectedKinds({ paidAt: null, refundStatus: 'NONE' })).toEqual([]);
    expect(expectedKinds(null)).toEqual([]);
  });

  it('expects an invoice once paid, and a credit note once refunded', () => {
    expect(expectedKinds(paid)).toEqual(['INVOICE']);
    expect(expectedKinds({ ...paid, refundStatus: 'PENDING' })).toEqual(['INVOICE']);
    expect(expectedKinds(refunded)).toEqual(['INVOICE', 'CREDIT_NOTE']);
  });
});

describe('missingKinds', () => {
  it('lists what has not arrived yet', () => {
    expect(missingKinds(paid, [])).toEqual(['INVOICE']);
    expect(missingKinds(paid, null)).toEqual(['INVOICE']);
    expect(missingKinds(paid, [{ kind: 'INVOICE' }])).toEqual([]);
    expect(missingKinds(refunded, [{ kind: 'INVOICE' }])).toEqual(['CREDIT_NOTE']);
    expect(missingKinds(refunded, [{ kind: 'INVOICE' }, { kind: 'CREDIT_NOTE' }])).toEqual([]);
  });
});

describe('fileNameFromDisposition', () => {
  it('reads the name the service sends', () => {
    expect(fileNameFromDisposition('attachment; filename="INV-2026-000042.pdf"', 'x.pdf')).toBe('INV-2026-000042.pdf');
    expect(fileNameFromDisposition('attachment; filename=CN-2026-000007.pdf', 'x.pdf')).toBe('CN-2026-000007.pdf');
  });

  it('falls back on a missing or strange name', () => {
    expect(fileNameFromDisposition(null, 'fallback.pdf')).toBe('fallback.pdf');
    expect(fileNameFromDisposition('attachment', 'fallback.pdf')).toBe('fallback.pdf');
    expect(fileNameFromDisposition('attachment; filename="../../evil.sh"', 'fallback.pdf')).toBe('fallback.pdf');
  });
});

describe('downloadDocument', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends the login token and shows the service message on an error', async () => {
    vi.stubGlobal('localStorage', { getItem: () => 'token-123' });
    const fetchStub = vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
      json: async () => ({ error: 'Document not found' }),
    });
    vi.stubGlobal('fetch', fetchStub);

    await expect(downloadDocument('/api/invoices/documents/INV-2026-000042/pdf', 'a.pdf')).rejects.toMatchObject({
      message: 'Document not found',
      status: 404,
    });
    expect(fetchStub).toHaveBeenCalledWith('/api/invoices/documents/INV-2026-000042/pdf', {
      headers: { Accept: 'application/pdf, application/json', Authorization: 'Bearer token-123' },
    });
  });

  // A download that never settles stays pending past this short wait.
  function settledOrPending(promise) {
    const later = new Promise((resolve) => setTimeout(() => resolve('pending'), 20));
    return Promise.race([promise.then(() => 'resolved', () => 'rejected'), later]);
  }

  it('ends the session when the service refuses the login token, and never settles', async () => {
    vi.stubGlobal('localStorage', { getItem: () => 'token-123' });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ error: 'Your login has expired or is not valid, log in again' }),
    }));
    const endSession = vi.fn();
    setUnauthorizedHandler(endSession);

    const download = downloadDocument('/api/invoices/documents/INV-2026-000042/pdf', 'a.pdf');
    expect(await settledOrPending(download)).toBe('pending');
    expect(endSession).toHaveBeenCalledOnce();
  });

  it('does not end the session for other errors', async () => {
    vi.stubGlobal('localStorage', { getItem: () => 'token-123' });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 404, json: async () => null }));
    const endSession = vi.fn();
    setUnauthorizedHandler(endSession);

    await expect(downloadDocument('/api/invoices/documents/INV-2026-000042/pdf', 'a.pdf')).rejects.toThrow();
    expect(endSession).not.toHaveBeenCalled();
  });
});
