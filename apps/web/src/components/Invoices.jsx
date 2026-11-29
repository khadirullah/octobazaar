import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../lib/api.js';
import { documentLabel, downloadDocument, downloadLabel, expectedKinds, missingKinds } from '../lib/invoices.js';
import { formatRupees } from '../lib/money.js';
import { formatDate } from '../lib/status.js';
import { ErrorMessage, Loading, Pagination } from './common.jsx';

const WAIT_MS = 2000;
const WAIT_TRIES = 5;
const KIND_ORDER = ['INVOICE', 'CREDIT_NOTE'];

// One button per PDF. The file comes with the login token, so it is fetched
// first and then saved, which takes a moment for the button to show.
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
        aria-label={`${downloadLabel(document.kind)} ${document.number}`}
      >
        {busy ? 'Downloading…' : downloadLabel(document.kind)}
      </button>
      <ErrorMessage message={error} />
    </div>
  );
}

// The invoice box on the order page. A paid order gets its invoice, and a
// refunded order its credit note, a moment after the order changes, so the
// box checks again a few times while one is still missing.
export function OrderDocuments({ order }) {
  const [documents, setDocuments] = useState(null);
  const [error, setError] = useState('');
  const [tries, setTries] = useState(0);
  const expected = expectedKinds(order);

  const load = useCallback(async () => {
    try {
      const data = await api(`/api/invoices/me/orders/${encodeURIComponent(order.id)}`);
      setDocuments(data.items);
      setError('');
    } catch (problem) {
      setError(problem.message);
    }
  }, [order.id]);

  // A refund while the page is open adds the credit note to what is expected,
  // so the checks start again.
  useEffect(() => {
    setTries(0);
    if (expected.length > 0) load();
  }, [load, expected.length]);

  const missing = documents === null ? [] : missingKinds(order, documents);
  // A failed load is tried again too, so a short outage of the invoices service heals by itself.
  const tryAgain = missing.length > 0 || error !== '';

  useEffect(() => {
    if (!tryAgain || tries >= WAIT_TRIES) return undefined;
    const timer = setTimeout(() => {
      setTries(tries + 1);
      load();
    }, WAIT_MS);
    return () => clearTimeout(timer);
  }, [tryAgain, tries, load]);

  if (expected.length === 0) return null;

  const kinds = KIND_ORDER.filter(
    (kind) => expected.includes(kind) || (documents || []).some((document) => document.kind === kind),
  );

  return (
    <section className="summary-box" aria-labelledby="order-documents-heading">
      <h2 id="order-documents-heading">{kinds.length > 1 ? 'Invoice and credit note' : 'Invoice'}</h2>
      {error && <ErrorMessage message={`Your invoice could not be loaded. ${error}`} />}
      {documents === null && !error && <Loading text="Loading your invoice…" />}
      {documents !== null && (
        <ul className="document-list">
          {kinds.map((kind) => {
            const document = documents.find((item) => item.kind === kind);
            const label = documentLabel(kind).toLowerCase();
            return (
              <li key={kind} className="document-item">
                {document ? (
                  <>
                    <div className="document-name">
                      {/* With one document the heading already names it. The label
                          only tells the invoice and the credit note apart. */}
                      {kinds.length > 1 && <strong>{documentLabel(kind)}</strong>}
                      <span className="mono">{document.number}</span>
                      <span className="muted">Issued {formatDate(document.issuedAt)}</span>
                    </div>
                    <DownloadButton document={document} />
                  </>
                ) : (
                  <p className="muted document-wait" role="status">
                    {tries >= WAIT_TRIES
                      ? `Your ${label} is on its way. Reload the page in a minute.`
                      : `Preparing your ${label}…`}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="hint">A demo document from a practice shop, not a tax invoice.</p>
    </section>
  );
}

const LIST_SIZE = 5;

// Every invoice and credit note of the customer, newest first, on the account page.
export function MyDocuments() {
  const [page, setPage] = useState(1);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let stillWanted = true;
    setError('');
    api(`/api/invoices/me/documents?page=${page}&pageSize=${LIST_SIZE}`)
      .then((data) => stillWanted && setResult(data))
      .catch((problem) => stillWanted && setError(problem.message));
    return () => {
      stillWanted = false;
    };
  }, [page]);

  return (
    <section className="panel" aria-labelledby="my-documents-heading">
      <h2 id="my-documents-heading">Invoices and credit notes</h2>
      {error && <ErrorMessage message={`Your invoices could not be loaded. ${error}`} />}
      {!result && !error && <Loading text="Loading your invoices…" />}
      {result && result.items.length === 0 && (
        <p className="muted">Each paid order gets an invoice here. A refund adds a credit note.</p>
      )}
      {result && result.items.length > 0 && (
        <>
          <ul className="document-list">
            {result.items.map((document) => (
              <li key={document.number} className="document-item">
                <div className="document-name">
                  <strong>{documentLabel(document.kind)}</strong>
                  <span className="mono">{document.number}</span>
                  <span>
                    <Link to={`/orders/${encodeURIComponent(document.orderId)}`}>Order #{document.orderId}</Link>
                    {', '}
                    {formatRupees(document.amountPaise)}
                    {', '}
                    {formatDate(document.issuedAt)}
                  </span>
                </div>
                <DownloadButton document={document} />
              </li>
            ))}
          </ul>
          <Pagination page={result.page} totalPages={result.totalPages} onChange={setPage} />
        </>
      )}
    </section>
  );
}
