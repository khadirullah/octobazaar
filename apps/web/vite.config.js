import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// The browser only calls relative /api/... paths. During development Vite
// forwards each prefix to the service that owns it. In production the built
// files are static, and whatever sits in front of them does this routing.
function apiProxy(env) {
  const targets = {
    '/api/catalog': env.CATALOG_URL || 'http://localhost:3001',
    '/api/users': env.USERS_URL || 'http://localhost:8001',
    '/api/cart': env.CART_URL || 'http://localhost:8002',
    '/api/orders': env.ORDERS_URL || 'http://localhost:8003',
    '/api/payments': env.PAYMENTS_URL || 'http://localhost:8004',
    // The shop never calls shipping itself. Forwarding it anyway makes this
    // dev server route every /api/ prefix, like the router in front of production.
    '/api/shipping': env.SHIPPING_URL || 'http://localhost:8006',
    '/api/reviews': env.REVIEWS_URL || 'http://localhost:8007',
    '/api/invoices': env.INVOICES_URL || 'http://localhost:8008',
    '/api/support': env.SUPPORT_URL || 'http://localhost:8009',
  };
  const proxy = {};
  for (const [prefix, target] of Object.entries(targets)) {
    proxy[prefix] = { target, changeOrigin: false };
  }
  return proxy;
}

// True when the path part of a request address has a ".." segment, written
// plainly or as %2e%2e. The proxy forwards the address as it came, so
// /api/cart/../../internal/... would reach the cart service's /internal/
// routes, which only other services should call.
export function hasDotDotSegment(url) {
  const path = url.split('?')[0];
  let decoded;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    // Broken percent encoding is refused as well.
    return true;
  }
  return decoded.split(/[/\\]/).includes('..');
}

// Answers 400 to such an address before the proxy sees it. The router in
// front of production has to do the same.
function refuseDotDotPaths() {
  const refuse = (request, response, next) => {
    if (hasDotDotSegment(request.url || '')) {
      response.statusCode = 400;
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ error: 'Bad address' }));
      return;
    }
    next();
  };
  return {
    name: 'refuse-dot-dot-paths',
    configureServer(server) {
      server.middlewares.use(refuse);
    },
    configurePreviewServer(server) {
      server.middlewares.use(refuse);
    },
  };
}

export default defineConfig(({ mode }) => {
  // An empty prefix loads every variable from .env, not only the VITE_ ones.
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env };
  const proxy = apiProxy(env);

  return {
    plugins: [refuseDotDotPaths(), react()],
    server: { port: 5173, strictPort: true, proxy },
    preview: { port: 4173, strictPort: true, proxy },
    test: { environment: 'node' },
  };
});
