import { describe, expect, it } from 'vitest';
import {
  checkHideReason,
  readFilters,
  reviewListQuery,
  reviewStatusLabel,
  reviewStatusTone,
  starsLabel,
} from './reviews.js';

describe('review labels', () => {
  it('turns each status into plain words and a badge colour', () => {
    expect(reviewStatusLabel('VISIBLE')).toBe('Visible');
    expect(reviewStatusLabel('HIDDEN')).toBe('Hidden');
    expect(reviewStatusLabel('GONE')).toBe('GONE');
    expect(reviewStatusTone('VISIBLE')).toBe('good');
    expect(reviewStatusTone('HIDDEN')).toBe('bad');
    expect(reviewStatusTone('GONE')).toBe('neutral');
  });

  it('says the stars in words', () => {
    expect(starsLabel(1)).toBe('1 star out of 5');
    expect(starsLabel(4)).toBe('4 stars out of 5');
  });
});

describe('reviewListQuery', () => {
  it('leaves out empty filters', () => {
    expect(reviewListQuery({ status: '', rating: 0, page: 1 })).toBe('page=1&pageSize=20');
  });

  it('adds the status and star filters', () => {
    expect(reviewListQuery({ status: 'HIDDEN', rating: 2, page: 3 })).toBe('page=3&pageSize=20&status=HIDDEN&rating=2');
  });
});

describe('readFilters', () => {
  it('reads the filters from the address', () => {
    expect(readFilters(new URLSearchParams('status=HIDDEN&rating=5&page=2'))).toEqual({
      status: 'HIDDEN',
      rating: 5,
      page: 2,
    });
  });

  it('ignores values the service would refuse', () => {
    expect(readFilters(new URLSearchParams('status=gone&rating=9&page=-1'))).toEqual({ status: '', rating: 0, page: 1 });
  });

  it('ignores part of a star, such as 2.5 from a hand edited link', () => {
    expect(readFilters(new URLSearchParams('rating=2.5&page=1.5'))).toEqual({ status: '', rating: 0, page: 1 });
    expect(readFilters(new URLSearchParams('rating=02'))).toEqual({ status: '', rating: 0, page: 1 });
  });
});

describe('checkHideReason', () => {
  it('needs 3 to 200 characters', () => {
    expect(checkHideReason('Spam link')).toBe('');
    expect(checkHideReason('  no ')).toBe('Say why in at least 3 characters, so the customer and other staff know');
    expect(checkHideReason('a'.repeat(201))).toBe('Keep the reason to 200 characters or fewer');
    expect(checkHideReason('a'.repeat(200))).toBe('');
  });
});
