// `npm run seed` creates the indexes and loads the sample products.
// It only inserts products that are missing, so running it twice is safe
// and it never overwrites stock or prices an admin has changed.

import { closeMongo, connectToMongo, processedEvents, products } from './db.ts';
import { logger } from './logger.ts';
import { SEED_PRODUCTS } from './seed-data.ts';

async function createIndexes() {
  await products().createIndex({ category: 1, active: 1, createdAt: -1 });
  await products().createIndex({ active: 1, pricePaise: 1 });
  await products().createIndex({ active: 1, stock: 1 });
  // Handled Kafka events only need keeping for a while. MongoDB deletes them after 30 days.
  await processedEvents().createIndex({ handledAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 30 });
}

async function insertMissingProducts() {
  let inserted = 0;
  // Each product gets a slightly older createdAt so "newest" sorting is stable.
  const start = Date.now();

  for (const [index, product] of SEED_PRODUCTS.entries()) {
    const createdAt = new Date(start - index * 60_000);
    const result = await products().updateOne(
      { _id: product._id },
      {
        $setOnInsert: {
          ...product,
          image: `${product._id}.svg`,
          active: true,
          createdAt,
          updatedAt: createdAt,
        },
      },
      { upsert: true },
    );
    if (result.upsertedCount === 1) {
      inserted += 1;
    }
  }
  return inserted;
}

async function main() {
  await connectToMongo();
  await createIndexes();
  const inserted = await insertMissingProducts();
  logger.info({ inserted, total: SEED_PRODUCTS.length }, 'seed finished');
  await closeMongo();
}

main().catch(async (error) => {
  logger.fatal({ err: error }, 'seed failed');
  await closeMongo().catch(() => {});
  process.exit(1);
});
