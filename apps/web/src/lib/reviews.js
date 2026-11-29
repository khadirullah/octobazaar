// Helpers for product reviews: the words next to the stars, the star bars on
// the product page, the form checks, and which button each delivered item gets.
// The reviews service checks everything again, so the form checks only save a
// round trip.

export const REVIEW_LIMITS = {
  titleMin: 3,
  titleMax: 80,
  textMin: 10,
  textMax: 1000,
};

export const RATING_WORDS = {
  1: 'Poor',
  2: 'Fair',
  3: 'Good',
  4: 'Very good',
  5: 'Excellent',
};

// Counts characters the way the reviews service does, after dropping the
// spaces at the ends. [...text] counts an emoji or "₹" as one character,
// where text.length would count some of them as two.
export function charCount(text) {
  return [...(text || '').trim()].length;
}

// "12 of 80 characters", with a nudge when the text is too short or too long.
export function charCountText(text, min, max) {
  const count = charCount(text);
  const base = `${count} of ${max} characters`;
  if (count > max) return `${base}, ${count - max} too many`;
  if (count < min) return `${base}, at least ${min}`;
  return base;
}

export function ratingLabel(stars) {
  const word = RATING_WORDS[stars];
  const count = stars === 1 ? '1 star' : `${stars} stars`;
  return word ? `${count}, ${word}` : count;
}

// "4.0", so whole numbers still line up with the others.
export function formatAverage(average) {
  return typeof average === 'number' ? average.toFixed(1) : '';
}

export function reviewCountText(count) {
  return count === 1 ? '1 review' : `${count} reviews`;
}

// The sentence a screen reader hears in place of the stars.
export function ratingText(average, count) {
  if (!count) return 'No reviews yet';
  return `Rated ${formatAverage(average)} out of 5 from ${reviewCountText(count)}`;
}

// One row per star count, 5 down to 1, with the share of reviews as a whole
// percent for the width of each bar.
export function starBreakdown(summary) {
  const stars = summary?.stars || {};
  const total = summary?.count || 0;
  return [5, 4, 3, 2, 1].map((value) => {
    const count = stars[value] || 0;
    return { stars: value, count, percent: total > 0 ? Math.round((count / total) * 100) : 0 };
  });
}

// Turns the batch answer {items: [{productId, average, count}]} into a lookup by product id.
export function summariesById(answer) {
  const lookup = {};
  for (const item of answer?.items || []) {
    lookup[item.productId] = item;
  }
  return lookup;
}

// Returns one message per field that has a problem, as an object.
export function checkReview({ rating, title, text }) {
  const errors = {};
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    errors.rating = 'Pick 1 to 5 stars';
  }
  const titleLength = charCount(title);
  if (titleLength < REVIEW_LIMITS.titleMin || titleLength > REVIEW_LIMITS.titleMax) {
    errors.title = `The title needs ${REVIEW_LIMITS.titleMin} to ${REVIEW_LIMITS.titleMax} characters`;
  }
  const textLength = charCount(text);
  if (textLength < REVIEW_LIMITS.textMin || textLength > REVIEW_LIMITS.textMax) {
    errors.text = `The review needs ${REVIEW_LIMITS.textMin} to ${REVIEW_LIMITS.textMax} characters`;
  }
  return errors;
}

// The review entry for one item on a delivered order:
//   edit     the customer already reviewed this product
//   write    the reviews service knows it was delivered to them
//   waiting  the order says delivered, but the reviews service has not read
//            the delivery event yet, which takes a moment
export function reviewActionFor(productId, myReviews, reviewable) {
  const review = (myReviews || []).find((item) => item.productId === productId);
  if (review) return { kind: 'edit', review };
  if ((reviewable || []).some((item) => item.productId === productId)) return { kind: 'write', review: null };
  return { kind: 'waiting', review: null };
}

// Each product once, in the order the order lists them.
export function uniqueItems(items) {
  const seen = new Set();
  return (items || []).filter((item) => {
    if (seen.has(item.productId)) return false;
    seen.add(item.productId);
    return true;
  });
}
