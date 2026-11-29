import { starsLabel } from '../lib/reviews.js';

const FIVE = [1, 2, 3, 4, 5];

function StarIcon() {
  return (
    <svg viewBox="0 0 24 24" focusable="false" aria-hidden="true">
      <path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.5 1.2 6.4L12 17.3l-5.7 3.1 1.2-6.4-4.7-4.5 6.4-.8z" />
    </svg>
  );
}

// A review's rating as five stars, with the number in words for screen readers.
export function Stars({ rating }) {
  return (
    <span className="stars">
      <span className="stars-row" aria-hidden="true">
        {FIVE.map((star) => (
          <span key={star} className={star <= rating ? 'star-on' : 'star-off'}>
            <StarIcon />
          </span>
        ))}
      </span>
      <span className="visually-hidden">{starsLabel(rating)}</span>
    </span>
  );
}
