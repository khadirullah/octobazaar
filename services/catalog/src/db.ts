import { type Collection, type Db, MongoClient } from 'mongodb';
import { config } from './config.ts';
import type { ProcessedEventDoc, ProductDoc } from './types.ts';

const client = new MongoClient(config.mongoUrl, {
  serverSelectionTimeoutMS: 5000,
});

let database: Db | undefined;

function connected(): Db {
  if (!database) {
    throw new Error('MongoDB is not connected yet. Call connectToMongo() first');
  }
  return database;
}

export async function connectToMongo(): Promise<Db> {
  await client.connect();
  database = client.db(config.mongoDb);
  return database;
}

export function products(): Collection<ProductDoc> {
  return connected().collection<ProductDoc>('products');
}

export function processedEvents(): Collection<ProcessedEventDoc> {
  return connected().collection<ProcessedEventDoc>('processed_events');
}

export async function pingMongo(): Promise<void> {
  await connected().command({ ping: 1 });
}

export async function closeMongo(): Promise<void> {
  await client.close();
}
