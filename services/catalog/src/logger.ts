import pino from 'pino';

// One JSON object per line on stdout. Kubernetes and most log collectors read this as is.
export const logger = pino({
  level: process.env.LOG_LEVEL || 'info',
  base: { service: 'catalog' },
  timestamp: pino.stdTimeFunctions.isoTime,
  // pino-http logs every request's headers. These three carry a login token or the
  // shared internal token, and anyone who can read the logs could reuse them.
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers["x-internal-token"]',
      'req.headers.cookie',
    ],
    censor: '[hidden]',
  },
});
