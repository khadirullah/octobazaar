import { describe, expect, it } from 'vitest';
import { errorMessageFor } from './api.js';
import { safeNextPath } from './navigation.js';

describe('errorMessageFor', () => {
  it('shows the message the service sent', () => {
    expect(errorMessageFor(409, { error: 'Only paid orders can be cancelled' })).toBe('Only paid orders can be cancelled');
  });

  it('falls back to plain words when there is no message', () => {
    expect(errorMessageFor(502, null)).toBe('The shop is having trouble right now. Try again in a minute.');
    expect(errorMessageFor(429, {})).toBe('Too many tries. Wait a minute and try again.');
    expect(errorMessageFor(418, { error: '' })).toBe('Something went wrong. Try again.');
  });
});

describe('safeNextPath', () => {
  it('keeps paths inside the shop', () => {
    expect(safeNextPath('/checkout')).toBe('/checkout');
  });

  it('refuses links that leave the shop', () => {
    expect(safeNextPath('https://evil.example')).toBe('/');
    expect(safeNextPath('//evil.example')).toBe('/');
    expect(safeNextPath(null)).toBe('/');
  });
});
