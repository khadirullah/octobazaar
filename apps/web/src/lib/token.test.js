import { describe, expect, it } from 'vitest';
import { userFromToken } from './token.js';

function makeToken(claims) {
  const encode = (value) =>
    Buffer.from(JSON.stringify(value)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(claims)}.signature`;
}

describe('userFromToken', () => {
  const claims = {
    sub: '7',
    email: 'demo.customer@example.com',
    name: 'आशा राव',
    role: 'customer',
    emailVerified: true,
    exp: 2000,
  };

  it('reads the user from the claims', () => {
    expect(userFromToken(makeToken(claims), 1000)).toEqual({
      id: '7',
      email: 'demo.customer@example.com',
      name: 'आशा राव',
      role: 'customer',
      emailVerified: true,
      expiresAt: 2000,
    });
  });

  it('returns null once the token has expired', () => {
    expect(userFromToken(makeToken(claims), 2000)).toBeNull();
  });

  it('returns null for a broken token', () => {
    expect(userFromToken('not-a-token')).toBeNull();
    expect(userFromToken('a.b.c')).toBeNull();
    expect(userFromToken(null)).toBeNull();
  });
});
