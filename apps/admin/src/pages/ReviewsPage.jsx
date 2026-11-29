import { Fragment, useEffect, useId, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ErrorMessage, Loading, Pagination, RowMessage, useTidyAddress } from '../components/common.jsx';
import { Stars } from '../components/Stars.jsx';
import { api } from '../lib/api.js';
import { isPastLastPage, pageForAddress, sameSearch } from '../lib/navigation.js';
import {
  HIDE_REASON_LIMITS,
  REVIEW_STATUS_LABELS,
  checkHideReason,
  readFilters,
  reviewListQuery,
  reviewStatusLabel,
  reviewStatusTone,
} from '../lib/reviews.js';
import { formatDateTime } from '../lib/status.js';

// Hide needs a reason, so a first click opens a small form. Showing a review
// again needs no reason and happens on the first click. `onStart` runs on the
// first click of either, so the message from the last action goes away.
function ReviewAction({ review, onStart, onDone }) {
  const reasonId = useId();
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function run(path, body) {
    setError('');
    setBusy(true);
    try {
      const updated = await api(`/api/reviews/admin/reviews/${review.id}/${path}`, { method: 'POST', body });
      setConfirming(false);
      setReason('');
      onDone(updated);
    } catch (problem) {
      setError(problem.message);
    } finally {
      setBusy(false);
    }
  }

  function hide(event) {
    event.preventDefault();
    const problem = checkHideReason(reason);
    if (problem) {
      setError(problem);
      return;
    }
    run('hide', { reason: reason.trim() });
  }

  if (review.status === 'HIDDEN') {
    return (
      <div className="review-action">
        <button
          type="button"
          className="button button-light button-small"
          disabled={busy}
          onClick={() => {
            onStart();
            run('unhide');
          }}
          aria-label={`Show again, the review "${review.title}"`}
        >
          {busy ? 'Working…' : 'Show again'}
        </button>
        <ErrorMessage message={error} />
      </div>
    );
  }

  if (!confirming) {
    return (
      <button
        type="button"
        className="button button-danger button-small"
        onClick={() => {
          onStart();
          setConfirming(true);
        }}
        aria-label={`Hide the review "${review.title}"`}
      >
        Hide
      </button>
    );
  }

  return (
    <form className="review-action hide-form" onSubmit={hide} noValidate>
      <label className="field" htmlFor={reasonId}>
        <span className="field-label">Reason</span>
        <input
          id={reasonId}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          maxLength={HIDE_REASON_LIMITS.max + 20}
          aria-describedby={`${reasonId}-hint`}
          autoFocus
        />
        <span className="field-hint" id={`${reasonId}-hint`}>
          The customer sees this reason. {HIDE_REASON_LIMITS.min} to {HIDE_REASON_LIMITS.max} characters,{' '}
          {[...reason.trim()].length} used.
        </span>
      </label>
      <ErrorMessage message={error} />
      <div className="form-actions">
        <button type="submit" className="button button-danger button-small" disabled={busy}>
          {busy ? 'Working…' : 'Yes, hide it'}
        </button>
        <button
          type="button"
          className="button button-light button-small"
          onClick={() => {
            setConfirming(false);
            setError('');
          }}
        >
          Go back
        </button>
      </div>
    </form>
  );
}

function successText(review) {
  return review.status === 'HIDDEN'
    ? `The review "${review.title}" is hidden. It no longer counts in the product's rating.`
    : `The review "${review.title}" is on the product page again.`;
}

export function ReviewsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = readFilters(searchParams);
  useTidyAddress({
    status: filters.status,
    rating: filters.rating ? String(filters.rating) : '',
    page: pageForAddress(searchParams),
  });
  const query = reviewListQuery(filters);

  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  // The last action's message and the review it is about, shown under that row.
  const [rowMessage, setRowMessage] = useState(null);
  const [reloadCount, setReloadCount] = useState(0);

  useEffect(() => {
    let stillWanted = true;
    setError('');
    api(`/api/reviews/admin/reviews?${query}`)
      .then((data) => stillWanted && setResult(data))
      .catch((problem) => stillWanted && setError(problem.message));
    return () => {
      stillWanted = false;
    };
    // Watches the query it sends, not the address, so taking an ignored value
    // out of the address does not load the same list twice.
  }, [query, reloadCount]);

  function changeFilter(name, value) {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(name, value);
    else next.delete(name);
    next.delete('page');
    setRowMessage(null);
    // The same filter leaves the address as it is, and the list only loads when
    // the address changes. So load it again here, and keep the rows on screen meanwhile.
    if (sameSearch(next, searchParams)) {
      setReloadCount(reloadCount + 1);
      return;
    }
    setResult(null);
    setSearchParams(next);
  }

  function changePage(newPage) {
    setRowMessage(null);
    const next = new URLSearchParams(searchParams);
    next.set('page', String(newPage));
    setSearchParams(next);
  }

  function replaceReview(updated) {
    setResult({ ...result, items: result.items.map((review) => (review.id === updated.id ? updated : review)) });
    setRowMessage({ id: updated.id, text: successText(updated) });
  }

  return (
    <>
      <div className="page-head">
        <h1>Reviews</h1>
        <div className="form-actions">
          <label className="sort">
            <span>Status</span>
            <select value={filters.status} onChange={(event) => changeFilter('status', event.target.value)}>
              <option value="">All</option>
              {Object.entries(REVIEW_STATUS_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="sort">
            <span>Stars</span>
            <select value={filters.rating || ''} onChange={(event) => changeFilter('rating', event.target.value)}>
              <option value="">Any</option>
              {[5, 4, 3, 2, 1].map((stars) => (
                <option key={stars} value={stars}>
                  {stars === 1 ? '1 star' : `${stars} stars`}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="button button-light"
            onClick={() => {
              setRowMessage(null);
              setReloadCount(reloadCount + 1);
            }}
          >
            Refresh
          </button>
        </div>
      </div>
      <p className="muted">
        Newest first. A hidden review leaves the product page and the average rating, and its author sees your reason.
      </p>

      <ErrorMessage message={error} />
      {!result && !error && <Loading text="Loading reviews…" />}
      {result && (
        <div className="panel table-scroll">
          <table className="stack-on-phone review-table">
            <thead>
              <tr>
                <th>Review</th>
                <th>Product</th>
                <th>Customer</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {result.items.map((review) => (
                <Fragment key={review.id}>
                  <tr className={review.status === 'HIDDEN' ? 'row-muted' : undefined}>
                    <td data-label="Review" className="review-cell">
                      <Stars rating={review.rating} />
                      <div className="review-cell-title">{review.title}</div>
                      <p className="review-cell-text">{review.text}</p>
                      <div className="muted small">
                        {formatDateTime(review.createdAt)}
                        {review.editedAt && `, edited ${formatDateTime(review.editedAt)}`}
                      </div>
                    </td>
                    <td className="long-text" data-label="Product">
                      {review.productName}
                      <div className="muted small mono">{review.productId}</div>
                    </td>
                    <td className="long-text" data-label="Customer">
                      {review.authorName}
                      <div className="muted small">{review.authorEmail}</div>
                      <div className="small">
                        <Link to={`/orders/${review.orderId}`}>Order #{review.orderId}</Link>
                      </div>
                    </td>
                    <td data-label="Status">
                      <span className={`badge badge-${reviewStatusTone(review.status)}`}>
                        {reviewStatusLabel(review.status)}
                      </span>
                      {review.status === 'HIDDEN' && (
                        <div className="muted small hidden-reason">
                          "{review.hiddenReason}"
                          {review.hiddenBy && (
                            <>
                              <br />
                              by {review.hiddenBy}
                            </>
                          )}
                        </div>
                      )}
                    </td>
                    <td data-label="Action">
                      <ReviewAction review={review} onStart={() => setRowMessage(null)} onDone={replaceReview} />
                    </td>
                  </tr>
                  {rowMessage?.id === review.id && <RowMessage columns={5} message={rowMessage.text} />}
                </Fragment>
              ))}
            </tbody>
          </table>
          {result.items.length === 0 && !isPastLastPage(result) && (
            <p className="muted">No reviews match this filter.</p>
          )}
          <Pagination page={result.page} totalPages={result.totalPages} onChange={changePage} />
        </div>
      )}
    </>
  );
}
