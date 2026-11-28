import type { LoginUser } from './types.ts';

// requireAdmin puts the checked login on the request for the routes after it.
declare module 'express-serve-static-core' {
  interface Request {
    user?: LoginUser;
  }
}
