import { useId, useState } from 'react';
import { RATING_WORDS, formatAverage, ratingLabel, ratingText } from '../lib/reviews.js';

const FIVE = [1, 2, 3, 4, 5];

function StarIcon() {
  return (
    <svg viewBox="0 0 24 24" focusable="false" aria-hidden="true">
      <path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.5 1.2 6.4L12 17.3l-5.7 3.1 1.2-6.4-4.7-4.5 6.4-.8z" />
    </svg>
  );
}

// Five stars, filled up to `value`, so 4.3 fills four stars and a third of the
// fifth. It is a picture only. Put the words next to it for screen readers.
export function Stars({ value, size = 'small' }) {
  const percent = Math.max(0, Math.min(100, ((Number(value) || 0) / 5) * 100));
  return (
    <span className={`stars stars-${size}`} aria-hidden="true">
      <span className="stars-row stars-empty">
        {FIVE.map((star) => (
          <StarIcon key={star} />
        ))}
      </span>
      <span className="stars-row stars-filled" style={{ width: `${percent}%` }}>
        {FIVE.map((star) => (
          <StarIcon key={star} />
        ))}
      </span>
    </span>
  );
}

// "★★★★☆ 4.3 (12)" for a product card. Screen readers hear the full sentence instead.
export function RatingLine({ average, count }) {
  if (!count) return null;
  return (
    <span className="rating-line">
      <Stars value={average} />
      <span aria-hidden="true">
        <span className="rating-number">{formatAverage(average)}</span> <span className="rating-count">({count})</span>
      </span>
      <span className="visually-hidden">{ratingText(average, count)}</span>
    </span>
  );
}

// The star rating in the review form: five radio buttons drawn as stars.
// Arrow keys move between them, like any radio group, and each one has a name
// such as "4 stars, Very good".
export function StarPicker({ value, onChange, error }) {
  const name = useId();
  const [hovered, setHovered] = useState(0);
  const shown = hovered || value || 0;

  return (
    <fieldset className={`star-picker${error ? ' field-has-error' : ''}`}>
      <legend className="field-label">Your rating</legend>
      <div className="star-picker-row">
        <div className="star-options" onMouseLeave={() => setHovered(0)}>
          {FIVE.map((star) => (
            <label
              key={star}
              className={`star-option${star <= shown ? ' star-option-on' : ''}`}
              onMouseEnter={() => setHovered(star)}
            >
              <input
                type="radio"
                className="star-input"
                name={name}
                value={star}
                checked={value === star}
                onChange={() => onChange(star)}
              />
              <StarIcon />
              <span className="visually-hidden">{ratingLabel(star)}</span>
            </label>
          ))}
        </div>
        <span className="star-picker-word" aria-hidden="true">
          {shown ? RATING_WORDS[shown] : 'Pick 1 to 5 stars'}
        </span>
      </div>
      {error && <span className="field-error">{error}</span>}
    </fieldset>
  );
}
