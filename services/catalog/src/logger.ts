import pino from 'pino';

// One JSON object per line on stdout. Kubernetes and most log collectors read this as is.
export const logger = pino({
  level: process.env.LOG_LEVEL || 'info',
  base: { service: 'catalog' },
  timestamp: pino.stdTimeFunctions.isoTime,
});
