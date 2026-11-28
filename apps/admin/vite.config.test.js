import { describe, expect, it } from 'vitest';
import { hasDotDotSegment } from './vite.config.js';

describe('hasDotDotSegment', () => {
  it('lets normal addresses through', () => {
    expect(hasDotDotSegment('/')).toBe(false);
    expect(hasDotDotSegment('/api/cart')).toBe(false);
    expect(hasDotDotSegment('/api/catalog/products?q=a..b')).toBe(false);
    expect(hasDotDotSegment('/node_modules/.vite/deps/react.js')).toBe(false);
    expect(hasDotDotSegment('/products/file..name')).toBe(false);
  });

  it('catches a plain .. segment', () => {
    expect(hasDotDotSegment('/api/cart/../../internal/carts/1/items')).toBe(true);
    expect(hasDotDotSegment('/api/cart/..')).toBe(true);
  });

  it('catches a .. segment written with percent encoding or a backslash', () => {
    expect(hasDotDotSegment('/api/cart/%2e%2e/%2E%2E/internal/carts/1/items')).toBe(true);
    expect(hasDotDotSegment('/api/cart/.%2e/internal')).toBe(true);
    expect(hasDotDotSegment('/api/cart/..%2finternal')).toBe(true);
    expect(hasDotDotSegment('/api/cart\\..\\internal')).toBe(true);
  });

  it('refuses broken percent encoding', () => {
    expect(hasDotDotSegment('/api/cart/%E0%A4%A')).toBe(true);
  });
});
