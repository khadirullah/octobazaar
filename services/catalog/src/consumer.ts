import kafkaPackage from '@confluentinc/kafka-javascript';
import { config } from './config.ts';
import { processedEvents } from './db.ts';
import { logger } from './logger.ts';
import { eventsHandled } from './metrics.ts';
import { releaseStock } from './stock.ts';
import type { OrderEvent } from './types.ts';

const { Kafka } = kafkaPackage.KafkaJS;

// These order events mean the items are coming back, so the stock goes up again.
const RELEASE_STOCK_EVENTS = new Set(['ORDER_CANCELLED', 'RETURN_APPROVED']);

// Sends the Kafka library's own log lines through our JSON logger,
// so every line on stdout stays one JSON object.
type KafkaLogFields = object | undefined;

const kafkaLogger = {
  info: (message: string, extra: KafkaLogFields) => logger.info({ kafka: extra }, message),
  warn: (message: string, extra: KafkaLogFields) => logger.warn({ kafka: extra }, message),
  error: (message: string, extra: KafkaLogFields) => logger.error({ kafka: extra }, message),
  debug: (message: string, extra: KafkaLogFields) => logger.debug({ kafka: extra }, message),
  namespace() {
    return kafkaLogger;
  },
  setLogLevel() {},
};

const kafka = new Kafka({
  kafkaJS: { clientId: 'catalog', brokers: config.kafkaBrokers, logger: kafkaLogger },
});

const consumer = kafka.consumer({
  kafkaJS: { groupId: 'catalog', fromBeginning: true },
});

async function handleEvent(event: OrderEvent): Promise<void> {
  if (!RELEASE_STOCK_EVENTS.has(event.type)) {
    eventsHandled.inc({ type: event.type, result: 'ignored' });
    return;
  }

  // Kafka can deliver the same event twice. The unique eventId stops us
  // from putting the same stock back twice.
  try {
    await processedEvents().insertOne({ _id: event.eventId, type: event.type, handledAt: new Date() });
  } catch (error) {
    if ((error as { code?: number }).code === 11000) {
      eventsHandled.inc({ type: event.type, result: 'duplicate' });
      logger.info({ eventId: event.eventId }, 'skipped an event already handled');
      return;
    }
    throw error;
  }

  const items = event.data.items.map((item) => ({
    productId: item.productId,
    quantity: item.quantity,
  }));
  await releaseStock(items);
  eventsHandled.inc({ type: event.type, result: 'stock_released' });
  logger.info({ orderId: event.orderId, type: event.type, items }, 'stock put back');
}

export async function startConsumer() {
  await consumer.connect();
  await consumer.subscribe({ topics: ['order-events'] });
  await consumer.run({
    eachMessage: async ({ message }) => {
      const text = message.value?.toString() ?? '';
      let event: OrderEvent;
      try {
        event = JSON.parse(text) as OrderEvent;
      } catch {
        logger.error({ value: text }, 'skipped a message that is not JSON');
        return;
      }
      await handleEvent(event);
    },
  });
  logger.info('reading order-events as consumer group catalog');
}

export async function stopConsumer() {
  await consumer.disconnect();
}
