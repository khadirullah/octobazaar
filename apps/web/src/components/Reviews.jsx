import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../lib/api.js';
import {
  REVIEW_LIMITS,
  charCountText,
  checkReview,
  formatAverage,
  ratingText,
  reviewActionFor,
  reviewCountText,
  starBreakdown,
  uniqueItems,
} from '../lib/reviews.js';
import { quoteAtSentenceEnd } from '../lib/quotes.js';
import { hasErrors } from '../lib/validation.js';
import { formatDate } from '../lib/status.js';
import { ErrorMessage, Loading, Pagination, SuccessMessage } from './common.jsx';
import { StarPicker, Stars } from './Stars.jsx';

const PAGE_SIZE = 5;

// ---------- Product page ----------

function RatingSummary({ summary }) {
  return (
    <div className="rating-summary">
      <p className="rating-big">
        <span className="rating-big-number">{formatAverage(summary.average)}</span>
        <span className="rating-out-of"> out of 5</span>
      </p>
      <Stars value={summary.average} size="large" />
      <p className="muted rating-total">{reviewCountText(summary.count)}</p>
      <ul className="star-bars">
        {starBreakdown(summary).map((row) => (
          <li key={row.stars}>
            <span className="star-bar-label">{row.stars === 1 ? '1 star' : `${row.stars} stars`}</span>
            <span className="star-bar" aria-hidden="true">
              <span className="star-bar-fill" style={{ width: `${row.percent}%` }} />
            </span>
            <span className="star-bar-count">
              {row.count}
              <span className="visually-hidden"> {row.count === 1 ? 'review' : 'reviews'}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ReviewCard({ review }) {
  return (
    <article className="review">
      <div className="review-head">
        <Stars value={review.rating} />
        <span className="visually-hidden">{review.rating} out of 5 stars.</span>
        <h3 className="review-title">{review.title}</h3>
      </div>
      <p className="review-meta">
        <span className="badge badge-good">Verified purchase</span>
        <span>
          {review.authorName}, {formatDate(review.createdAt)}
          {review.editedAt && ', edited'}
        </span>
      </p>
      <p className="review-text">{review.text}</p>
    </article>
  );
}

// The reviews section under a product. It loads on its own, so the product
// still shows when the reviews service is down.
export function ProductReviews({ productId }) {
  const [page, setPage] = useState(1);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    setPage(1);
  }, [productId]);

  useEffect(() => {
    let stillWanted = true;
    setError('');
    const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
    api(`/api/reviews/products/${encodeURIComponent(productId)}?${params}`)
      .then((data) => stillWanted && setResult(data))
      .catch((problem) => stillWanted && setError(problem.message));
    return () => {
      stillWanted = false;
    };
  }, [productId, page]);

  function changePage(newPage) {
    setPage(newPage);
    document.getElementById('reviews')?.scrollIntoView({ block: 'start' });
  }

  return (
    <section className="panel reviews-panel" id="reviews" aria-labelledby="reviews-heading">
      <h2 id="reviews-heading">Ratings and reviews</h2>
      {error && <ErrorMessage message={`Reviews could not be loaded. ${error}`} />}
      {!result && !error && <Loading text="Loading reviews…" />}
      {result && result.summary.count === 0 && (
        <p className="muted">
          No reviews yet. Customers who received this product can review it from their order page.
        </p>
      )}
      {result && result.summary.count > 0 && (
        <div className="reviews-layout">
          <RatingSummary summary={result.summary} />
          <div className="review-list">
            {result.items.map((review) => (
              <ReviewCard key={review.id} review={review} />
            ))}
            <Pagination page={result.page} totalPages={result.totalPages} onChange={changePage} />
          </div>
        </div>
      )}
    </section>
  );
}

// "4.3 out of 5, 12 reviews", next to the price, linking down to the reviews.
export function ProductRatingLink({ productId }) {
  const [summary, setSummary] = useState(null);

  useEffect(() => {
    let stillWanted = true;
    api(`/api/reviews/summary?ids=${encodeURIComponent(productId)}`)
      .then((data) => stillWanted && setSummary(data.items[0] || null))
      .catch(() => stillWanted && setSummary(null));
    return () => {
      stillWanted = false;
    };
  }, [productId]);

  if (!summary || !summary.count) return null;
  return (
    <a className="rating-link" href="#reviews">
      <Stars value={summary.average} />
      <span aria-hidden="true">
        {formatAverage(summary.average)} · {reviewCountText(summary.count)}
      </span>
      <span className="visually-hidden">{ratingText(summary.average, summary.count)}. Go to the reviews.</span>
    </a>
  );
}

// ---------- The review form ----------

// A text field with its label, a live character count under it, and its error.
// The count and the error are tied to the field, so a screen reader reads them
// when the field gets focus.
function CountedField({ id, label, count, error, render }) {
  const describedBy = error ? `${id}-count ${id}-error` : `${id}-count`;
  return (
    <div className={`field${error ? ' field-has-error' : ''}`}>
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      {render({ id, 'aria-describedby': describedBy, 'aria-invalid': error ? true : undefined })}
      <span className="field-hint" id={`${id}-count`}>
        {count}
      </span>
      {error && (
        <span className="field-error" id={`${id}-error`}>
          {error}
        </span>
      )}
    </div>
  );
}

// Writes a new review, or changes or deletes the customer's own.
function ReviewForm({ productId, productName, review, onSaved, onDeleted, onCancel }) {
  const formId = useId();
  const [rating, setRating] = useState(review?.rating || 0);
  const [title, setTitle] = useState(review?.title || '');
  const [text, setText] = useState(review?.text || '');
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setError('');
    const problems = checkReview({ rating, title, text });
    setErrors(problems);
    if (hasErrors(problems)) return;

    setBusy(true);
    try {
      const body = { rating, title: title.trim(), text: text.trim() };
      const saved = review
        ? await api(`/api/reviews/me/reviews/${review.id}`, { method: 'PUT', body })
        : await api('/api/reviews/me/reviews', { method: 'POST', body: { productId, ...body } });
      onSaved(saved, review ? 'Your review is updated.' : 'Thanks. Your review is on the product page now.');
    } catch (problem) {
      setError(problem.message);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setError('');
    setBusy(true);
    try {
      await api(`/api/reviews/me/reviews/${review.id}`, { method: 'DELETE' });
      onDeleted('Your review is deleted. You can write a new one any time.');
    } catch (problem) {
      setError(problem.message);
      setBusy(false);
    }
  }

  return (
    <form className="review-form" onSubmit={submit} noValidate aria-label={`Review of ${productName}`}>
      <StarPicker value={rating} onChange={setRating} error={errors.rating} />

      <CountedField
        id={`${formId}-title`}
        label="Title"
        count={charCountText(title, REVIEW_LIMITS.titleMin, REVIEW_LIMITS.titleMax)}
        error={errors.title}
        render={(props) => (
          <input
            {...props}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={REVIEW_LIMITS.titleMax + 20}
            placeholder="Sum it up in a few words"
          />
        )}
      />

      <CountedField
        id={`${formId}-text`}
        label="Your review"
        count={charCountText(text, REVIEW_LIMITS.textMin, REVIEW_LIMITS.textMax)}
        error={errors.text}
        render={(props) => (
          <textarea
            {...props}
            value={text}
            onChange={(event) => setText(event.target.value)}
            rows={5}
            maxLength={REVIEW_LIMITS.textMax + 50}
            placeholder="What did you like or dislike? How did you use it?"
          />
        )}
      />

      <ErrorMessage message={error} />
      <div className="form-actions">
        <button type="submit" className="button" disabled={busy}>
          {busy ? 'Saving…' : review ? 'Save changes' : 'Post review'}
        </button>
        <button type="button" className="button button-light" onClick={onCancel}>
          Cancel
        </button>
        {review && !confirmDelete && (
          <button type="button" className="link-button link-danger" onClick={() => setConfirmDelete(true)}>
            Delete review
          </button>
        )}
      </div>
      {review && confirmDelete && (
        <div className="confirm-delete" role="group" aria-label="Delete your review">
          <p>Delete your review of {productName}? This cannot be undone.</p>
          <div className="form-actions">
            <button type="button" className="button button-danger" onClick={remove} disabled={busy}>
              Yes, delete it
            </button>
            <button type="button" className="button button-light" onClick={() => setConfirmDelete(false)}>
              Keep it
            </button>
          </div>
        </div>
      )}
    </form>
  );
}

// ---------- Order page ----------

const WAIT_MS = 2000;
const WAIT_TRIES = 5;

function OwnReviewNote({ review }) {
  if (review.status === 'HIDDEN') {
    return (
      <p className="review-hidden-note">
        The shop hid this review, so only you can see it. The reason given was {quoteAtSentenceEnd(review.hiddenReason)}
      </p>
    );
  }
  return null;
}

// One row per product on a delivered order, with "Write a review" or
// "Edit your review". The form opens in place.
export function OrderReviews({ order }) {
  const [mine, setMine] = useState(null);
  const [reviewable, setReviewable] = useState(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [openFor, setOpenFor] = useState('');
  const [tries, setTries] = useState(0);
  const messageRef = useRef(null);

  // The form folds away after saving, and on a phone the message then sits above
  // the screen. Bring it into view so the customer sees the review was saved. A
  // layout effect scrolls before the browser draws, so the shorter page never
  // shows at the old scroll position.
  useLayoutEffect(() => {
    if (message) messageRef.current?.scrollIntoView({ block: 'nearest' });
  }, [message]);

  const load = useCallback(async () => {
    try {
      const [own, open] = await Promise.all([api('/api/reviews/me/reviews'), api('/api/reviews/me/reviewable')]);
      setMine(own.items);
      setReviewable(open.items);
      setError('');
    } catch (problem) {
      setError(problem.message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const items = uniqueItems(order.items);
  const actions = items.map((item) => ({ item, action: reviewActionFor(item.productId, mine, reviewable) }));
  const waiting = mine !== null && actions.some(({ action }) => action.kind === 'waiting');

  // The reviews service learns about a delivery a moment after the order page
  // does. Ask again a few times, so the button appears without a reload.
  useEffect(() => {
    if (!waiting || tries >= WAIT_TRIES) return undefined;
    const timer = setTimeout(() => {
      setTries(tries + 1);
      load();
    }, WAIT_MS);
    return () => clearTimeout(timer);
  }, [waiting, tries, load]);

  function saved(review, text) {
    setMine([review, ...(mine || []).filter((item) => item.id !== review.id)]);
    setReviewable((reviewable || []).filter((item) => item.productId !== review.productId));
    setOpenFor('');
    setMessage(text);
  }

  function deleted(productId, text) {
    setOpenFor('');
    setMessage(text);
    setMine((mine || []).filter((item) => item.productId !== productId));
    load();
  }

  return (
    <section className="panel" aria-labelledby="order-reviews-heading">
      <h2 id="order-reviews-heading">Review your items</h2>
      <p className="muted">Your review shows on the product page with a "Verified purchase" badge.</p>
      <div ref={messageRef}>
        <SuccessMessage message={message} />
      </div>
      {error && <ErrorMessage message={`Reviews could not be loaded. ${error}`} />}
      {mine === null && !error && <Loading text="Loading your reviews…" />}
      {mine !== null && (
        <ul className="order-review-list">
          {actions.map(({ item, action }) => (
            <li key={item.productId} className="order-review-item">
              <div className="order-review-head">
                <div className="order-review-name">
                  <Link to={`/products/${encodeURIComponent(item.productId)}`}>{item.name}</Link>
                  {action.kind === 'edit' && (
                    <span className="order-review-own">
                      <Stars value={action.review.rating} />
                      <span className="muted">
                        You gave it {action.review.rating} {action.review.rating === 1 ? 'star' : 'stars'}
                      </span>
                    </span>
                  )}
                </div>
                {action.kind !== 'waiting' && openFor !== item.productId && (
                  <button
                    type="button"
                    className={`button ${action.kind === 'edit' ? 'button-light' : ''} button-small`}
                    onClick={() => {
                      setMessage('');
                      setOpenFor(item.productId);
                    }}
                    aria-label={`${action.kind === 'edit' ? 'Edit your review' : 'Write a review'} of ${item.name}`}
                  >
                    {action.kind === 'edit' ? 'Edit your review' : 'Write a review'}
                  </button>
                )}
                {action.kind === 'waiting' && (
                  <span className="muted order-review-wait">
                    {tries >= WAIT_TRIES ? 'Reviews open soon after delivery. Reload in a minute.' : 'Opening reviews…'}
                  </span>
                )}
              </div>
              {action.kind === 'edit' && openFor !== item.productId && <OwnReviewNote review={action.review} />}
              {openFor === item.productId && (
                <ReviewForm
                  productId={item.productId}
                  productName={item.name}
                  review={action.review}
                  onSaved={saved}
                  onDeleted={(text) => deleted(item.productId, text)}
                  onCancel={() => setOpenFor('')}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
