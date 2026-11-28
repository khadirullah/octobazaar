import express, { type Request } from 'express';
import type { Filter, Sort } from 'mongodb';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { requireAdmin, requireInternal } from './auth.ts';
import { products } from './db.ts';
import { stockReservations } from './metrics.ts';
import {
  CATEGORIES, CATEGORY_IDS, pickEditableFields, searchFilter, toApiProduct, validateProductInput,
} from './products.ts';
import {
  OutOfStockError, releaseStock, reserveStock, validateStockItems,
} from './stock.ts';
import type { ProductDoc, StockItem } from './types.ts';

const imagesFolder = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'images');

const SORTS: Record<string, Sort> = {
  newest: { createdAt: -1 },
  price_asc: { pricePaise: 1 },
  price_desc: { pricePaise: -1 },
};

// A query string value as one plain string. ?a=1&a=2 or ?a[b]=1 count as missing.
function queryText(req: Request, name: string): string | undefined {
  const value = req.query[name];
  return typeof value === 'string' && value !== '' ? value : undefined;
}

// ---------- Public routes, for shoppers ----------

export const publicRoutes = express.Router();

publicRoutes.use('/images', express.static(imagesFolder, { maxAge: '1d' }));

publicRoutes.get('/categories', async (req, res) => {
  const counts = await products().aggregate<{ _id: string; count: number }>([
    { $match: { active: true } },
    { $group: { _id: '$category', count: { $sum: 1 } } },
  ]).toArray();

  const countByCategory = Object.fromEntries(counts.map((row) => [row._id, row.count]));
  res.json(CATEGORIES.map((category) => ({
    ...category,
    productCount: countByCategory[category.id] || 0,
  })));
});

// GET /api/catalog/products?category=mobiles&q=nova&sort=price_asc&page=1&pageSize=12
// GET /api/catalog/products?ids=MOB-1001,TV-2001 returns those products, even hidden ones,
// so the cart can show that an item is no longer sold.
publicRoutes.get('/products', async (req, res) => {
  const idList = queryText(req, 'ids');
  if (idList) {
    const ids = idList.split(',').slice(0, 50);
    const docs = await products().find({ _id: { $in: ids } }).toArray();
    return res.json({ items: docs.map(toApiProduct) });
  }

  const filter: Filter<ProductDoc> = { active: true };
  const category = req.query.category;
  if (category) {
    if (typeof category !== 'string' || !CATEGORY_IDS.includes(category)) {
      return res.status(400).json({ error: `category must be one of ${CATEGORY_IDS.join(', ')}` });
    }
    filter.category = category;
  }
  const search = searchFilter(queryText(req, 'q') ?? '');
  if (search) {
    Object.assign(filter, search);
  }

  const sort = SORTS[queryText(req, 'sort') ?? 'newest'] ?? SORTS.newest;
  const pageSize = Math.min(Math.max(Number(req.query.pageSize) || 12, 1), 48);
  const page = Math.max(Number(req.query.page) || 1, 1);

  const [docs, total] = await Promise.all([
    products().find(filter).sort({ ...(sort as Record<string, 1 | -1>), _id: 1 }).skip((page - 1) * pageSize).limit(pageSize).toArray(),
    products().countDocuments(filter),
  ]);

  res.json({
    items: docs.map(toApiProduct),
    page,
    pageSize,
    total,
    totalPages: Math.ceil(total / pageSize),
  });
});

publicRoutes.get('/products/:id', async (req, res) => {
  const doc = await products().findOne({ _id: req.params.id, active: true });
  if (!doc) {
    return res.status(404).json({ error: 'Product not found' });
  }
  res.json(toApiProduct(doc));
});

// ---------- Admin routes, for staff ----------

export const adminRoutes = express.Router();
adminRoutes.use(requireAdmin);

adminRoutes.get('/products', async (req, res) => {
  const filter: Filter<ProductDoc> = {};
  const category = queryText(req, 'category');
  if (category && CATEGORY_IDS.includes(category)) {
    filter.category = category;
  }
  const docs = await products().find(filter).sort({ category: 1, _id: 1 }).toArray();
  res.json({ items: docs.map(toApiProduct) });
});

adminRoutes.get('/low-stock', async (req, res) => {
  const threshold = Number(queryText(req, 'threshold')) || 5;
  const docs = await products()
    .find({ active: true, stock: { $lt: threshold } })
    .sort({ stock: 1 })
    .toArray();
  res.json({ threshold, items: docs.map(toApiProduct) });
});

adminRoutes.post('/products', async (req, res) => {
  const input = req.body || {};
  const problems = validateProductInput(input, { isNew: true });
  if (problems.length > 0) {
    return res.status(400).json({ error: problems.join('; ') });
  }

  const now = new Date();
  const doc: ProductDoc = {
    _id: input.id as string,
    name: '',
    category: input.category as string,
    pricePaise: 0,
    mrpPaise: 0,
    stock: 0,
    brand: '',
    description: '',
    highlights: [],
    active: true,
    image: `default-${input.category}.svg`,
    ...pickEditableFields(input),
    createdAt: now,
    updatedAt: now,
  };

  try {
    await products().insertOne(doc);
  } catch (error) {
    if ((error as { code?: number }).code === 11000) {
      return res.status(409).json({ error: `A product with id ${input.id} already exists` });
    }
    throw error;
  }
  req.log.info({ productId: doc._id, admin: req.user?.email }, 'product created');
  res.status(201).json(toApiProduct(doc));
});

adminRoutes.put('/products/:id', async (req, res) => {
  const input = req.body || {};
  const existing = await products().findOne({ _id: req.params.id });
  if (!existing) {
    return res.status(404).json({ error: 'Product not found' });
  }

  const problems = validateProductInput(input, { isNew: false, stored: existing });
  if (problems.length > 0) {
    return res.status(400).json({ error: problems.join('; ') });
  }

  const updated = await products().findOneAndUpdate(
    { _id: req.params.id },
    { $set: { ...pickEditableFields(input), updatedAt: new Date() } },
    { returnDocument: 'after' },
  );
  if (!updated) {
    return res.status(404).json({ error: 'Product not found' });
  }
  req.log.info({ productId: updated._id, admin: req.user?.email }, 'product updated');
  res.json(toApiProduct(updated));
});

// ---------- Internal routes, called only by the orders service ----------

export const internalRoutes = express.Router();
internalRoutes.use(requireInternal);

internalRoutes.post('/stock/reserve', async (req, res) => {
  const problem = validateStockItems(req.body?.items);
  if (problem) {
    return res.status(400).json({ error: problem });
  }
  try {
    const items = await reserveStock(req.body.items as StockItem[]);
    stockReservations.inc({ result: 'reserved' });
    res.json({ items });
  } catch (error) {
    if (error instanceof OutOfStockError) {
      stockReservations.inc({ result: 'out_of_stock' });
      return res.status(409).json({ error: error.message, productId: error.productId });
    }
    throw error;
  }
});

internalRoutes.post('/stock/release', async (req, res) => {
  const problem = validateStockItems(req.body?.items);
  if (problem) {
    return res.status(400).json({ error: problem });
  }
  const items = req.body.items as StockItem[];
  await releaseStock(items);
  res.json({ released: items.length });
});
