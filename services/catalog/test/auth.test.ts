import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';

// config.ts reads these when the module loads, so set them before importing.
process.env.MONGO_URL = 'mongodb://localhost:27017';
process.env.KAFKA_BROKERS = 'localhost:9092';
process.env.JWT_SECRET = 'test-secret-that-is-at-least-32-characters';
process.env.INTERNAL_TOKEN = 'test-internal-token';

const { requireAdmin } = await import('../src/auth.ts');

const claims = { sub: '1', email: 'admin@example.com', name: 'Admin', role: 'admin', iss: 'octobazaar-users' };

// Runs requireAdmin with only the parts of Express it touches.
function callRequireAdmin(authorization?: string) {
  const answer = { status: 0, body: undefined as unknown, passed: false };
  const req = { get: (name: string) => (name === 'authorization' ? authorization : undefined) } as Request;
  const res = {
    status(code: number) {
      answer.status = code;
      return this;
    },
    json(body: unknown) {
      answer.body = body;
      return this;
    },
  } as unknown as Response;
  const next: NextFunction = () => {
    answer.passed = true;
  };
  requireAdmin(req, res, next);
  return answer;
}

test('no token asks the caller to log in', () => {
  for (const authorization of [undefined, 'Basic abc']) {
    const answer = callRequireAdmin(authorization);
    assert.equal(answer.status, 401);
    assert.deepEqual(answer.body, { error: 'Log in first' });
  }
});

test('a Bearer header with nothing after it counts as no token', () => {
  for (const authorization of ['Bearer', 'Bearer ', 'Bearer    ']) {
    const answer = callRequireAdmin(authorization);
    assert.equal(answer.status, 401);
    assert.deepEqual(answer.body, { error: 'Log in first' });
  }
});

test('a refused token asks the caller to log in again', () => {
  const otherSecret = jwt.sign(claims, 'another-secret-that-is-also-32-characters', { expiresIn: '1h' });
  const expired = jwt.sign({ ...claims, exp: Math.floor(Date.now() / 1000) - 60 }, process.env.JWT_SECRET!);
  const unsigned = jwt.sign(claims, '', { algorithm: 'none' });

  for (const token of [otherSecret, expired, unsigned, 'not.a.token']) {
    const answer = callRequireAdmin(`Bearer ${token}`);
    assert.equal(answer.status, 401);
    assert.deepEqual(answer.body, { error: 'Your login has expired or is not valid, log in again' });
    assert.equal(answer.passed, false);
  }
});

test('a token from another issuer, or with no issuer, is refused', () => {
  const { iss, ...withoutIssuer } = claims;
  const otherIssuer = jwt.sign({ ...claims, iss: 'someone-else' }, process.env.JWT_SECRET!, { expiresIn: '1h' });
  const noIssuer = jwt.sign(withoutIssuer, process.env.JWT_SECRET!, { expiresIn: '1h' });

  for (const token of [otherIssuer, noIssuer]) {
    const answer = callRequireAdmin(`Bearer ${token}`);
    assert.equal(answer.status, 401);
    assert.deepEqual(answer.body, { error: 'Your login has expired or is not valid, log in again' });
    assert.equal(answer.passed, false);
  }
});

test('a token with no expiry is refused', () => {
  const noExpiry = jwt.sign(claims, process.env.JWT_SECRET!);

  const answer = callRequireAdmin(`Bearer ${noExpiry}`);
  assert.equal(answer.status, 401);
  assert.deepEqual(answer.body, { error: 'Your login has expired or is not valid, log in again' });
  assert.equal(answer.passed, false);
});

test('only HS256 is accepted, even with the right secret', () => {
  for (const algorithm of ['HS384', 'HS512'] as const) {
    const token = jwt.sign(claims, process.env.JWT_SECRET!, { algorithm, expiresIn: '1h' });

    const answer = callRequireAdmin(`Bearer ${token}`);
    assert.equal(answer.status, 401);
    assert.deepEqual(answer.body, { error: 'Your login has expired or is not valid, log in again' });
  }
});

test('a customer token gets 403 and an admin token passes', () => {
  const customer = jwt.sign({ ...claims, role: 'customer' }, process.env.JWT_SECRET!, { expiresIn: '1h' });
  assert.equal(callRequireAdmin(`Bearer ${customer}`).status, 403);

  const admin = jwt.sign(claims, process.env.JWT_SECRET!, { expiresIn: '1h' });
  assert.equal(callRequireAdmin(`Bearer ${admin}`).passed, true);
});
