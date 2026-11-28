import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { config } from './config.ts';
import type { LoginUser } from './types.ts';

// The users service signs every login token with JWT_SECRET and writes its
// own name as the issuer. Catalog checks the signature, the issuer and the
// expiry, then reads the role from the token.
const ISSUER = 'octobazaar-users';

// "Bearer " with nothing after it carries no token, so it counts as none.
function readToken(req: Request): string | null {
  const header = req.get('authorization') || '';
  if (!header.startsWith('Bearer ')) {
    return null;
  }
  const token = header.slice('Bearer '.length).trim();
  return token === '' ? null : token;
}

function verifyToken(token: string): LoginUser | null {
  try {
    const claims = jwt.verify(token, config.jwtSecret, {
      algorithms: ['HS256'],
      issuer: ISSUER,
    });
    // jwt.verify checks exp only when it is there, and every token the users
    // service signs has one.
    if (typeof claims === 'string' || typeof claims.exp !== 'number') {
      return null;
    }
    return claims as LoginUser;
  } catch {
    return null;
  }
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const token = readToken(req);
  if (token === null) {
    return res.status(401).json({ error: 'Log in first' });
  }
  // A token that was sent but refused gets its own text, so the caller knows
  // that logging in again fixes it.
  const user = verifyToken(token);
  if (!user) {
    return res.status(401).json({ error: 'Your login has expired or is not valid, log in again' });
  }
  if (user.role !== 'admin') {
    return res.status(403).json({ error: 'Admins only' });
  }
  req.user = user;
  next();
}

// Calls between services carry a shared token in X-Internal-Token.
// The /internal paths should also never be routed from the internet.
export function requireInternal(req: Request, res: Response, next: NextFunction) {
  if (req.get('x-internal-token') !== config.internalToken) {
    return res.status(401).json({ error: 'Internal calls only' });
  }
  next();
}
