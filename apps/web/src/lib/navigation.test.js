import { describe, expect, it } from 'vitest';
import { readPage } from './navigation.js';

const pageOf = (query) => readPage(new URLSearchParams(query));

describe('readPage', () => {
  it('reads a whole page number', () => {
    expect(pageOf('page=1')).toBe(1);
    expect(pageOf('page=2')).toBe(2);
  });

  it('counts a missing page as page 1', () => {
    expect(pageOf('')).toBe(1);
    expect(pageOf('page=')).toBe(1);
  });

  it('counts a page below 1 or not a whole number as page 1', () => {
    expect(pageOf('page=-1')).toBe(1);
    expect(pageOf('page=0')).toBe(1);
    expect(pageOf('page=2.5')).toBe(1);
    expect(pageOf('page=abc')).toBe(1);
  });
});
