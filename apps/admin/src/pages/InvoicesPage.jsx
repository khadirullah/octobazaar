import { useEffect, useId, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ErrorMessage, Loading, Pagination, useTidyAddress } from '../components/common.jsx';
import { api } from '../lib/api.js';
import {
  DOCUMENT_KIND_LABELS,
  EARLIEST_DATE,
  checkFilters,
  documentLabel,
  documentListQuery,
  documentTone,
  downloadDocument,
  formatSize,
  readFilters,
} from '../lib/invoices.js';
import { formatRupees } from '../lib/money.js';
import { isPastLastPage, pageForAddress, sameSearch } from '../lib/navigation.js';
import { formatDateTime } from '../lib/status.js';

function DownloadButton({ document }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function download() {
    setError('');
    setBusy(true);
    try {
      await downloadDocument(document.downloadUrl, document.fileName);
    } catch (problem) {
      setError(problem.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="document-download">
      <button
        type="button"
        className="button button-light button-small"
        onClick={download}
        disabled={busy}
        aria-label={`Download PDF ${document.number}`}
      >
        {busy ? 'Downloading…' : 'Download PDF'}
      </button>
      <ErrorMessage message={error} />
    </div>
  );
}

// The filters live in the page address, so a filtered list can be shared or reloaded.
function FilterForm({ filters, onApply }) {
  const id = useId();
  const [draft, setDraft] = useState(filters);
  const [error, setError] = useState('');
  // A date typed only in part, such as 28/11/yyyy, gives an empty value, so the
  // boxes themselves are asked whether they hold an unfinished date.
  const fromBox = useRef(null);
  const toBox = useRef(null);

  // React leaves a half typed date on screen when the value it sets is empty,
  // because the box already reports an empty value. Setting it by hand clears it.
  function clearUnfinishedDates() {
    for (const box of [fromBox.current, toBox.current]) {
      if (box?.validity.badInput) box.value = '';
    }
  }

  useEffect(() => {
    setDraft(filters);
    clearUnfinishedDates();
    // Only a change of address resets the form, not every render.
  }, [filters.kind, filters.from, filters.to, filters.orderId]);

  function change(name, value) {
    setDraft({ ...draft, [name]: value });
  }

  function submit(event) {
    event.preventDefault();
    const problem = checkFilters({
      ...draft,
      fromUnfinished: fromBox.current.validity.badInput,
      toUnfinished: toBox.current.validity.badInput,
    });
    setError(problem);
    if (!problem) onApply({ ...draft, orderId: draft.orderId.trim().replace(/^#/, '') });
  }

  function clear() {
    setError('');
    clearUnfinishedDates();
    onApply({ kind: '', from: '', to: '', orderId: '' });
  }

  return (
    <form className="panel invoice-filters" onSubmit={submit} noValidate aria-label="Filter documents">
      <div className="invoice-filter-fields">
        <label className="field" htmlFor={`${id}-kind`}>
          <span className="field-label">Kind</span>
          <select id={`${id}-kind`} value={draft.kind} onChange={(event) => change('kind', event.target.value)}>
            <option value="">All</option>
            {Object.entries(DOCUMENT_KIND_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="field" htmlFor={`${id}-from`}>
          <span className="field-label">Issued from</span>
          <input
            id={`${id}-from`}
            ref={fromBox}
            type="date"
            min={EARLIEST_DATE}
            max="9999-12-31"
            value={draft.from}
            onChange={(event) => change('from', event.target.value)}
          />
        </label>
        <label className="field" htmlFor={`${id}-to`}>
          <span className="field-label">Issued to</span>
          <input
            id={`${id}-to`}
            ref={toBox}
            type="date"
            min={EARLIEST_DATE}
            max="9999-12-31"
            value={draft.to}
            onChange={(event) => change('to', event.target.value)}
          />
        </label>
        <label className="field" htmlFor={`${id}-order`}>
          <span className="field-label">Order number</span>
          <input
            id={`${id}-order`}
            inputMode="numeric"
            autoComplete="off"
            value={draft.orderId}
            onChange={(event) => change('orderId', event.target.value)}
          />
        </label>
      </div>
      <ErrorMessage message={error} />
      <div className="form-actions">
        <button type="submit" className="button">
          Apply filters
        </button>
        <button type="button" className="button button-light" onClick={clear}>
          Clear
        </button>
      </div>
    </form>
  );
}

export function InvoicesPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = readFilters(searchParams);
  useTidyAddress({
    kind: filters.kind,
    from: filters.from,
    to: filters.to,
    orderId: filters.orderId,
    page: pageForAddress(searchParams),
  });
  const query = documentListQuery(filters);

  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [reloadCount, setReloadCount] = useState(0);

  useEffect(() => {
    let stillWanted = true;
    setError('');
    api(`/api/invoices/admin/documents?${query}`)
      .then((data) => stillWanted && setResult(data))
      .catch((problem) => stillWanted && setError(problem.message));
    return () => {
      stillWanted = false;
    };
    // Watches the query it sends, not the address, so taking an ignored value
    // out of the address does not load the same list twice.
  }, [query, reloadCount]);

  function applyFilters(values) {
    const next = new URLSearchParams();
    for (const name of ['kind', 'from', 'to', 'orderId']) {
      if (values[name]) next.set(name, values[name]);
    }
    // The same filters leave the address as it is, and the list only loads when
    // the address changes. So load it again here, and keep the rows on screen meanwhile.
    if (sameSearch(next, searchParams)) {
      setReloadCount(reloadCount + 1);
      return;
    }
    setResult(null);
    setSearchParams(next);
  }

  function changePage(newPage) {
    const next = new URLSearchParams(searchParams);
    next.set('page', String(newPage));
    setSearchParams(next);
  }

  return (
    <>
      <div className="page-head">
        <h1>Invoices</h1>
        <button type="button" className="button button-light" onClick={() => setReloadCount(reloadCount + 1)}>
          Refresh
        </button>
      </div>
      <p className="muted">
        Newest first. Every paid order gets an invoice, and every refund a credit note that cancels it. Dates are in
        India time.
      </p>

      <FilterForm filters={filters} onApply={applyFilters} />

      <ErrorMessage message={error} />
      {!result && !error && <Loading text="Loading documents…" />}
      {result && (
        <div className="panel table-scroll">
          <p className="muted small">
            {result.total === 1 ? '1 document' : `${result.total} documents`} match.
          </p>
          <table className="stack-on-phone invoice-table">
            <thead>
              <tr>
                <th>Document</th>
                <th>Order</th>
                <th>Customer</th>
                <th className="number">Amount</th>
                <th>Issued</th>
                <th>PDF</th>
              </tr>
            </thead>
            <tbody>
              {result.items.map((document) => (
                <tr key={document.number}>
                  <td data-label="Document">
                    <span className="mono document-number">{document.number}</span>{' '}
                    <span className={`badge badge-${documentTone(document.kind)}`}>{documentLabel(document.kind)}</span>
                    {document.invoiceNumber && (
                      <div className="muted small">
                        Cancels <span className="document-number">{document.invoiceNumber}</span>
                      </div>
                    )}
                  </td>
                  <td data-label="Order">
                    <Link to={`/orders/${encodeURIComponent(document.orderId)}`}>Order #{document.orderId}</Link>
                  </td>
                  <td className="long-text" data-label="Customer">
                    {document.customerName}
                    <div className="muted small">{document.customerEmail}</div>
                  </td>
                  <td data-label="Amount" className="number">
                    {formatRupees(document.amountPaise)}
                  </td>
                  <td data-label="Issued">
                    {formatDateTime(document.issuedAt)}
                    <div className="muted small">{formatSize(document.sizeBytes)}</div>
                  </td>
                  <td data-label="PDF">
                    <DownloadButton document={document} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {result.items.length === 0 && !isPastLastPage(result) && (
            <p className="muted">No documents match these filters.</p>
          )}
          <Pagination page={result.page} totalPages={result.totalPages} onChange={changePage} />
        </div>
      )}
    </>
  );
}
