import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, errorMessageFor, setUnauthorizedHandler } from './api.js';
import { safeNextPath } from './navigation.js';

describe('errorMessageFor', () => {
  it('shows the message the service sent', () => {
    expect(errorMessageFor(409, { error: 'Only paid orders can be cancelled' })).toBe('Only paid orders can be cancelled');
  });

  it('falls back to plain words when there is no message', () => {
    expect(errorMessageFor(502, null)).toBe('A service is having trouble right now. Try again in a minute.');
    expect(errorMessageFor(429, {})).toBe('Too many tries. Wait a minute and try again.');
    expect(errorMessageFor(418, { error: '' })).toBe('Something went wrong. Try again.');
  });
});

describe('safeNextPath', () => {
  it('keeps paths inside the admin app', () => {
    expect(safeNextPath('/orders/42')).toBe('/orders/42');
  });

  it('refuses links that leave the admin app', () => {
    expect(safeNextPath('https://evil.example')).toBe('/');
    expect(safeNextPath('//evil.example')).toBe('/');
    expect(safeNextPath(null)).toBe('/');
  });
});

describe('api', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    setUnauthorizedHandler(() => {});
  });

  function answer(status, body) {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status, text: async () => JSON.stringify(body) }));
  }

  // Resolves to 'pending' when the promise has not settled after other waiting work has run.
  function settledOrPending(promise) {
    const later = new Promise((resolve) => setTimeout(() => resolve('pending'), 20));
    return Promise.race([promise.then(() => 'resolved', () => 'rejected'), later]);
  }

  it('ends the session on a 401 and never settles, so the page shows no error before the login page', async () => {
    vi.stubGlobal('localStorage', { getItem: () => 'old-token' });
    answer(401, { error: 'Log in first' });
    const endSession = vi.fn();
    setUnauthorizedHandler(endSession);

    expect(await settledOrPending(api('/api/catalog/admin/products'))).toBe('pending');
    expect(endSession).toHaveBeenCalledTimes(1);
  });

  it('still shows a 401 when nobody was logged in, such as a wrong password', async () => {
    vi.stubGlobal('localStorage', { getItem: () => null });
    answer(401, { error: 'Wrong email or password' });
    const endSession = vi.fn();
    setUnauthorizedHandler(endSession);

    await expect(api('/api/users/login', { method: 'POST', body: {} })).rejects.toMatchObject({
      message: 'Wrong email or password',
      status: 401,
    });
    expect(endSession).not.toHaveBeenCalled();
  });

  it('shows other errors as before', async () => {
    vi.stubGlobal('localStorage', { getItem: () => 'admin-token' });
    answer(409, { error: 'Only paid orders can be cancelled' });
    await expect(api('/api/orders/admin/orders/1/cancel', { method: 'POST' })).rejects.toMatchObject({ status: 409 });
  });
});
