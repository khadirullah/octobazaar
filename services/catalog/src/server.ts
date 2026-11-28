import express, { type NextFunction, type Request, type Response } from 'express';
import { pinoHttp } from 'pino-http';
import { config } from './config.ts';
import { startConsumer, stopConsumer } from './consumer.ts';
import { closeMongo, connectToMongo, pingMongo } from './db.ts';
import { logger } from './logger.ts';
import { registry, trackRequests } from './metrics.ts';
import { adminRoutes, internalRoutes, publicRoutes } from './routes.ts';

const app = express();
app.use(express.json({ limit: '100kb' }));
app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url.startsWith('/health') || req.url === '/metrics' } }));
app.use(trackRequests);

// Liveness: the process is up. Kubernetes restarts the pod when this fails.
app.get('/health/live', (req, res) => {
  res.json({ status: 'ok' });
});

// Readiness: the service can do its job. Kubernetes stops sending traffic when this fails.
app.get('/health/ready', async (req, res) => {
  try {
    await pingMongo();
    res.json({ status: 'ok', mongo: 'ok' });
  } catch (error) {
    res.status(503).json({ status: 'not ready', mongo: (error as Error).message });
  }
});

app.get('/metrics', async (req, res) => {
  res.set('Content-Type', registry.contentType);
  res.send(await registry.metrics());
});

app.use('/api/catalog/admin', adminRoutes);
app.use('/api/catalog', publicRoutes);
app.use('/internal', internalRoutes);

app.use((req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// Express knows this is the error handler because it takes four arguments,
// so next stays in the list even though it is not used.
app.use((error: Error & { type?: string }, req: Request, res: Response, _next: NextFunction) => {
  if (error.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Body is not valid JSON' });
  }
  req.log.error({ err: error }, 'request failed');
  res.status(500).json({ error: 'Something went wrong' });
});

async function main() {
  await connectToMongo();
  logger.info('connected to MongoDB');

  const server = app.listen(config.port, () => {
    logger.info({ port: config.port }, 'catalog listening');
  });

  await startConsumer();

  // Kubernetes sends SIGTERM before it stops a pod. Finish the requests in
  // flight, leave the consumer group cleanly, then exit.
  let shuttingDown = false;
  async function shutDown(signal: NodeJS.Signals) {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'shutting down');
    server.close();
    await stopConsumer().catch((error) => logger.error({ err: error }, 'consumer did not stop cleanly'));
    await closeMongo();
    process.exit(0);
  }
  process.on('SIGTERM', () => shutDown('SIGTERM'));
  process.on('SIGINT', () => shutDown('SIGINT'));
}

main().catch((error) => {
  logger.fatal({ err: error }, 'catalog could not start');
  process.exit(1);
});
