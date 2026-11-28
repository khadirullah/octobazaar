import type { NextFunction, Request, Response } from 'express';
import client from 'prom-client';

export const registry = new client.Registry();
registry.setDefaultLabels({ service: 'catalog' });
client.collectDefaultMetrics({ register: registry });

const httpRequests = new client.Counter({
  name: 'http_requests_total',
  help: 'HTTP requests handled, by method, route and status code',
  labelNames: ['method', 'route', 'status'],
  registers: [registry],
});

const httpDuration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'Time spent handling HTTP requests',
  labelNames: ['method', 'route'],
  buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
  registers: [registry],
});

export const stockReservations = new client.Counter({
  name: 'catalog_stock_reservations_total',
  help: 'Stock reservations for checkout, by result',
  labelNames: ['result'],
  registers: [registry],
});

export const eventsHandled = new client.Counter({
  name: 'catalog_kafka_events_total',
  help: 'Kafka events read from order-events, by type and result',
  labelNames: ['type', 'result'],
  registers: [registry],
});

// Records every request once it finishes. The route label uses the route
// pattern, such as /api/catalog/products/:id, so ids do not explode the label count.
export function trackRequests(req: Request, res: Response, next: NextFunction) {
  const startedAt = process.hrtime.bigint();
  res.on('finish', () => {
    const route = req.route ? req.baseUrl + req.route.path : 'unmatched';
    const seconds = Number(process.hrtime.bigint() - startedAt) / 1e9;
    httpRequests.inc({ method: req.method, route, status: res.statusCode });
    httpDuration.observe({ method: req.method, route }, seconds);
  });
  next();
}
