import { afterEach, describe, expect, it, vi } from 'vitest';
import { setUnauthorizedHandler } from './api.js';
import {
  checkFilters,
  documentLabel,
  documentListQuery,
  documentTone,
  downloadDocument,
  fileNameFromDisposition,
  formatSize,
  isRealDate,
  readFilters,
} from './invoices.js';

describe('labels', () => {
  it('names each kind and picks its badge colour', () => {
    expect(documentLabel('INVOICE')).toBe('Invoice');
    expect(documentLabel('CREDIT_NOTE')).toBe('Credit note');
    expect(documentTone('INVOICE')).toBe('good');
    expect(documentTone('CREDIT_NOTE')).toBe('bad');
    expect(documentTone('OTHER')).toBe('neutral');
  });
});

describe('readFilters', () => {
  it('reads good values from the address', () => {
    const params = new URLSearchParams('kind=CREDIT_NOTE&from=2026-11-01&to=2026-11-30&orderId=42&page=3');
    expect(readFilters(params)).toEqual({
      kind: 'CREDIT_NOTE',
      from: '2026-11-01',
      to: '2026-11-30',
      orderId: '42',
      page: 3,
    });
  });

  it('drops values the service would refuse', () => {
    const params = new URLSearchParams('kind=REFUND&from=1/11/2026&to=yesterday&orderId=-4&page=zero');
    expect(readFilters(params)).toEqual({ kind: '', from: '', to: '', orderId: '', page: 1 });
  });

  it('drops a date that does not exist and a page that is not whole', () => {
    expect(readFilters(new URLSearchParams('from=2026-13-45&to=2026-02-31&page=1.5'))).toEqual({
      kind: '',
      from: '',
      to: '',
      orderId: '',
      page: 1,
    });
  });

  it('drops both dates when they are the wrong way round', () => {
    expect(readFilters(new URLSearchParams('from=2026-12-01&to=2026-01-01'))).toMatchObject({ from: '', to: '' });
  });
});

describe('isRealDate', () => {
  it('takes dates on the calendar, including 29 February in a leap year', () => {
    expect(isRealDate('2026-11-30')).toBe(true);
    expect(isRealDate('2028-02-29')).toBe(true);
    expect(isRealDate('0001-01-01')).toBe(true);
  });

  it('refuses dates with the right shape that do not exist', () => {
    expect(isRealDate('2026-02-29')).toBe(false);
    expect(isRealDate('2026-02-31')).toBe(false);
    expect(isRealDate('2026-13-45')).toBe(false);
    expect(isRealDate('2026-00-10')).toBe(false);
    expect(isRealDate('')).toBe(false);
  });
});

describe('documentListQuery', () => {
  it('leaves out empty filters', () => {
    expect(documentListQuery({ kind: '', from: '', to: '', orderId: '', page: 1 })).toBe('page=1&pageSize=20');
    expect(documentListQuery({ kind: 'INVOICE', from: '2026-11-01', to: '', orderId: '42', page: 2 })).toBe(
      'page=2&pageSize=20&kind=INVOICE&from=2026-11-01&orderId=42',
    );
  });
});

describe('checkFilters', () => {
  it('accepts empty and good filters, and an order number typed with #', () => {
    expect(checkFilters({ from: '', to: '', orderId: '' })).toBe('');
    expect(checkFilters({ from: '2026-11-01', to: '2026-11-01', orderId: '#42' })).toBe('');
  });

  it('refuses a bad order number or dates the wrong way round', () => {
    expect(checkFilters({ orderId: 'abc' })).toBe('The order number is a whole number, such as 42');
    expect(checkFilters({ orderId: '0' })).toBe('The order number is a whole number, such as 42');
    expect(checkFilters({ from: '2026-11-30', to: '2026-11-01' })).toBe(
      'The first day must be on or before the last day',
    );
  });

  it('refuses a year with more than four digits', () => {
    expect(checkFilters({ from: '82026-02-11', to: '' })).toBe('Type each date as dd/mm/yyyy, with a four digit year');
    expect(checkFilters({ from: '', to: '20261-11-28' })).toBe('Type each date as dd/mm/yyyy, with a four digit year');
  });

  it('refuses a year before 2000, such as 0261 from a fifth digit typed into 2026', () => {
    const message = 'Pick dates in the year 2000 or later. Check the year for a typo.';
    expect(checkFilters({ from: '0261-11-28', to: '' })).toBe(message);
    expect(checkFilters({ from: '', to: '1999-12-31' })).toBe(message);
    expect(checkFilters({ from: '0261-11-28', to: '2026-11-28' })).toBe(message);
  });

  it('refuses a date typed only in part or one that does not exist, which the box reports as empty', () => {
    expect(checkFilters({ from: '', to: '', orderId: '', fromUnfinished: true })).toBe(
      'The "Issued from" date does not exist or is not finished. Type a real date as dd/mm/yyyy, or clear it.',
    );
    expect(checkFilters({ from: '2026-11-01', to: '', orderId: '', toUnfinished: true })).toBe(
      'The "Issued to" date does not exist or is not finished. Type a real date as dd/mm/yyyy, or clear it.',
    );
  });

  it('takes 1 January 2000 and later', () => {
    expect(checkFilters({ from: '2000-01-01', to: '2026-11-28' })).toBe('');
  });
});

describe('formatSize', () => {
  it('writes bytes, kilobytes and megabytes', () => {
    expect(formatSize(900)).toBe('900 bytes');
    expect(formatSize(28262)).toBe('27.6 KB');
    expect(formatSize(3 * 1024 * 1024)).toBe('3.0 MB');
    expect(formatSize(undefined)).toBe('');
  });
});

describe('fileNameFromDisposition', () => {
  it('reads the name, or falls back on anything odd', () => {
    expect(fileNameFromDisposition('attachment; filename="CN-2026-000007.pdf"', 'x.pdf')).toBe('CN-2026-000007.pdf');
    expect(fileNameFromDisposition('attachment; filename="a b.exe"', 'x.pdf')).toBe('x.pdf');
    expect(fileNameFromDisposition(undefined, 'x.pdf')).toBe('x.pdf');
  });
});

describe('downloadDocument', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    setUnauthorizedHandler(() => {});
  });

  // Resolves to 'pending' when the promise has not settled after other waiting work has run.
  function settledOrPending(promise) {
    const later = new Promise((resolve) => setTimeout(() => resolve('pending'), 20));
    return Promise.race([promise.then(() => 'resolved', () => 'rejected'), later]);
  }

  function answer(status, body) {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status, json: async () => body });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  it('asks for JSON too, so an error comes back with its real status and message', async () => {
    vi.stubGlobal('localStorage', { getItem: () => 'admin-token' });
    const fetchMock = answer(404, { error: 'Document not found' });
    await expect(downloadDocument('/api/invoices/admin/documents/INV-2026-000001/pdf', 'a.pdf')).rejects.toThrow(
      'Document not found',
    );
    expect(fetchMock.mock.calls[0][1].headers.Accept).toBe('application/pdf, application/json');
  });

  it('ends the session on a 401 and never settles, like every other request', async () => {
    vi.stubGlobal('localStorage', { getItem: () => 'old-token' });
    answer(401, { error: 'Your login has expired or is not valid, log in again' });
    const endSession = vi.fn();
    setUnauthorizedHandler(endSession);

    const download = downloadDocument('/api/invoices/admin/documents/INV-2026-000042/pdf', 'a.pdf');
    expect(await settledOrPending(download)).toBe('pending');
    expect(endSession).toHaveBeenCalledTimes(1);
  });

  it('shows a 401 as an error when no token was sent', async () => {
    vi.stubGlobal('localStorage', { getItem: () => null });
    answer(401, { error: 'Log in first' });
    const endSession = vi.fn();
    setUnauthorizedHandler(endSession);

    await expect(downloadDocument('/api/invoices/admin/documents/INV-2026-000042/pdf', 'a.pdf')).rejects.toMatchObject(
      { message: 'Log in first', status: 401 },
    );
    expect(endSession).not.toHaveBeenCalled();
  });

  it('shows the service message when the file is missing', async () => {
    vi.stubGlobal('localStorage', { getItem: () => 'admin-token' });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        json: async () => ({ error: 'The PDF of INV-2026-000042 is missing' }),
      }),
    );
    await expect(downloadDocument('/api/invoices/admin/documents/INV-2026-000042/pdf', 'a.pdf')).rejects.toMatchObject(
      { message: 'The PDF of INV-2026-000042 is missing', status: 500 },
    );
  });
});
