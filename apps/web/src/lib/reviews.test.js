import { describe, expect, it } from 'vitest';
import {
  charCount,
  charCountText,
  checkReview,
  formatAverage,
  ratingLabel,
  ratingText,
  reviewActionFor,
  reviewCountText,
  starBreakdown,
  summariesById,
  uniqueItems,
} from './reviews.js';

describe('charCount', () => {
  it('counts characters after the spaces at the ends', () => {
    expect(charCount('  Great phone  ')).toBe(11);
    expect(charCount('')).toBe(0);
    expect(charCount(undefined)).toBe(0);
  });

  it('counts an emoji or a rupee sign as one, like the service', () => {
    expect(charCount('₹₹₹')).toBe(3);
    expect(charCount('👍👍')).toBe(2);
  });
});

describe('charCountText', () => {
  it('shows the count and the limit', () => {
    expect(charCountText('Great phone', 3, 80)).toBe('11 of 80 characters');
  });

  it('says how many more or fewer are needed', () => {
    expect(charCountText('Ok', 3, 80)).toBe('2 of 80 characters, at least 3');
    expect(charCountText('a'.repeat(85), 3, 80)).toBe('85 of 80 characters, 5 too many');
  });
});

describe('rating words', () => {
  it('names each star count', () => {
    expect(ratingLabel(1)).toBe('1 star, Poor');
    expect(ratingLabel(4)).toBe('4 stars, Very good');
  });

  it('shows the average with one decimal and counts reviews', () => {
    expect(formatAverage(4)).toBe('4.0');
    expect(formatAverage(4.3)).toBe('4.3');
    expect(formatAverage(null)).toBe('');
    expect(reviewCountText(1)).toBe('1 review');
    expect(reviewCountText(12)).toBe('12 reviews');
  });

  it('writes the sentence a screen reader hears', () => {
    expect(ratingText(4.3, 12)).toBe('Rated 4.3 out of 5 from 12 reviews');
    expect(ratingText(5, 1)).toBe('Rated 5.0 out of 5 from 1 review');
    expect(ratingText(null, 0)).toBe('No reviews yet');
  });
});

describe('starBreakdown', () => {
  it('lists 5 down to 1 with whole percents', () => {
    const rows = starBreakdown({ count: 3, stars: { 5: 2, 4: 0, 3: 1, 2: 0, 1: 0 } });
    expect(rows.map((row) => row.stars)).toEqual([5, 4, 3, 2, 1]);
    expect(rows[0]).toEqual({ stars: 5, count: 2, percent: 67 });
    expect(rows[2]).toEqual({ stars: 3, count: 1, percent: 33 });
    expect(rows[1].percent).toBe(0);
  });

  it('gives empty bars when there are no reviews', () => {
    expect(starBreakdown({ count: 0, stars: {} }).every((row) => row.percent === 0)).toBe(true);
    expect(starBreakdown(null)).toHaveLength(5);
  });
});

describe('summariesById', () => {
  it('turns the batch answer into a lookup', () => {
    const lookup = summariesById({
      items: [
        { productId: 'MOB-1001', average: 4.5, count: 2 },
        { productId: 'TV-2001', average: null, count: 0 },
      ],
    });
    expect(lookup['MOB-1001'].average).toBe(4.5);
    expect(lookup['TV-2001'].count).toBe(0);
    expect(summariesById(null)).toEqual({});
  });
});

describe('checkReview', () => {
  const good = { rating: 4, title: 'Great phone', text: 'The battery lasts two days.' };

  it('accepts a good review', () => {
    expect(checkReview(good)).toEqual({});
  });

  it('needs a star rating', () => {
    expect(checkReview({ ...good, rating: 0 }).rating).toBe('Pick 1 to 5 stars');
    expect(checkReview({ ...good, rating: null }).rating).toBe('Pick 1 to 5 stars');
  });

  it('checks the title and text lengths', () => {
    expect(checkReview({ ...good, title: 'Ok' }).title).toBe('The title needs 3 to 80 characters');
    expect(checkReview({ ...good, title: 'a'.repeat(81) }).title).toBeDefined();
    expect(checkReview({ ...good, text: 'Too short' }).text).toBe('The review needs 10 to 1000 characters');
    expect(checkReview({ ...good, text: 'a'.repeat(1001) }).text).toBeDefined();
    expect(checkReview({ ...good, text: `   ${'a'.repeat(10)}   ` })).toEqual({});
  });
});

describe('reviewActionFor', () => {
  const mine = [{ id: '3', productId: 'MOB-1001', rating: 5 }];
  const reviewable = [{ productId: 'TV-2001' }];

  it('offers an edit for a product already reviewed', () => {
    expect(reviewActionFor('MOB-1001', mine, reviewable)).toEqual({ kind: 'edit', review: mine[0] });
  });

  it('offers a new review for a delivered product', () => {
    expect(reviewActionFor('TV-2001', mine, reviewable).kind).toBe('write');
  });

  it('waits while the delivery has not reached the reviews service', () => {
    expect(reviewActionFor('FAS-3001', mine, reviewable).kind).toBe('waiting');
    expect(reviewActionFor('FAS-3001', null, null).kind).toBe('waiting');
  });
});

describe('uniqueItems', () => {
  it('keeps each product once, in order', () => {
    const items = [{ productId: 'A' }, { productId: 'B' }, { productId: 'A' }];
    expect(uniqueItems(items).map((item) => item.productId)).toEqual(['A', 'B']);
    expect(uniqueItems(undefined)).toEqual([]);
  });
});
