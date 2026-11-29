import { describe, expect, it } from 'vitest';
import { MAX_PAGE, isPastLastPage, pageForAddress, readPage, sameSearch, tidyAddress } from './navigation.js';
import { readOrderFilters } from './status.js';
import { readFilters as readInvoiceFilters } from './invoices.js';

describe('sameSearch', () => {
  it('matches the same names and values in any order', () => {
    expect(sameSearch(new URLSearchParams('kind=INVOICE&orderId=42'), { orderId: '42', kind: 'INVOICE' })).toBe(true);
    expect(sameSearch(new URLSearchParams(''), {})).toBe(true);
  });

  it('tells a different value, a missing name or another page apart', () => {
    expect(sameSearch(new URLSearchParams('q=demo'), { q: 'sample' })).toBe(false);
    expect(sameSearch(new URLSearchParams('status=OPEN'), {})).toBe(false);
    expect(sameSearch(new URLSearchParams('q=demo&page=2'), { q: 'demo' })).toBe(false);
  });
});

describe('isPastLastPage', () => {
  it('spots a page after the last one', () => {
    expect(isPastLastPage({ page: 99, totalPages: 5 })).toBe(true);
    expect(isPastLastPage({ page: 6, totalPages: 5 })).toBe(true);
  });

  it('accepts every real page, and any page of an empty list', () => {
    expect(isPastLastPage({ page: 5, totalPages: 5 })).toBe(false);
    expect(isPastLastPage({ page: 1, totalPages: 1 })).toBe(false);
    expect(isPastLastPage({ page: 3, totalPages: 0 })).toBe(false);
  });
});

describe('readPage', () => {
  const page = (query) => readPage(new URLSearchParams(query));

  it('reads a whole page number', () => {
    expect(page('page=3')).toBe(3);
    expect(page(`page=${MAX_PAGE}`)).toBe(MAX_PAGE);
  });

  it('counts anything else as page 1, so the service never sees it', () => {
    expect(page('')).toBe(1);
    expect(page('page=1.5')).toBe(1);
    expect(page('page=0')).toBe(1);
    expect(page('page=-2')).toBe(1);
    expect(page('page=abc')).toBe(1);
    expect(page('page=99999999999')).toBe(1);
  });
});

describe('pageForAddress', () => {
  const page = (query) => pageForAddress(new URLSearchParams(query));

  it('keeps a page number the list uses, page 1 included', () => {
    expect(page('page=3')).toBe('3');
    expect(page('page=1')).toBe('1');
  });

  it('leaves out a page number the list ignored', () => {
    expect(page('')).toBe('');
    expect(page('page=1.5')).toBe('');
    expect(page('page=abc')).toBe('');
    expect(page('page=0')).toBe('');
    expect(page('page=99999999999')).toBe('');
  });
});

describe('tidyAddress', () => {
  // The Orders page reads its address this way.
  function tidyOrders(query) {
    const params = new URLSearchParams(query);
    const { status } = readOrderFilters(params);
    const tidy = tidyAddress(params, { status, page: pageForAddress(params) });
    return tidy === null ? null : tidy.toString();
  }

  it('takes out a value the list ignored, and keeps the rest', () => {
    expect(tidyOrders('status=nonsense')).toBe('');
    expect(tidyOrders('page=1.5')).toBe('');
    expect(tidyOrders('status=PAID&page=abc')).toBe('status=PAID');
  });

  it('takes out a name the page does not read, such as a typo', () => {
    expect(tidyOrders('sttaus=PAID')).toBe('');
  });

  it('keeps only the value the list uses when a name is there twice', () => {
    expect(tidyOrders('status=PAID&status=nonsense')).toBe('status=PAID');
  });

  it('leaves an address the list fully uses alone, in any order', () => {
    expect(tidyOrders('')).toBeNull();
    expect(tidyOrders('status=PAID&page=2')).toBeNull();
    expect(tidyOrders('page=2&status=PAID')).toBeNull();
    expect(tidyOrders('page=1')).toBeNull();
  });

  it('drops dates that do not exist or are the wrong way round on the Invoices page', () => {
    function tidyInvoices(query) {
      const params = new URLSearchParams(query);
      const { kind, from, to, orderId } = readInvoiceFilters(params);
      const tidy = tidyAddress(params, { kind, from, to, orderId, page: pageForAddress(params) });
      return tidy === null ? null : tidy.toString();
    }
    expect(tidyInvoices('from=2026-02-31')).toBe('');
    expect(tidyInvoices('from=2026-12-01&to=2026-01-01')).toBe('');
    expect(tidyInvoices('kind=REFUND&orderId=abc&to=2026-11-30')).toBe('to=2026-11-30');
    expect(tidyInvoices('orderId=%2042%20')).toBe('orderId=42');
    expect(tidyInvoices('kind=INVOICE&from=2026-11-01')).toBeNull();
  });
});
