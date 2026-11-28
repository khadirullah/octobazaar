import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ProductDoc } from '../src/types.ts';

// config.ts reads these when the module loads, so set them before importing.
process.env.MONGO_URL = 'mongodb://localhost:27017';
process.env.KAFKA_BROKERS = 'localhost:9092';
process.env.JWT_SECRET = 'test-secret-that-is-at-least-32-characters';
process.env.INTERNAL_TOKEN = 'test-internal-token';

const { searchFilter, toApiProduct, validateProductInput } = await import('../src/products.ts');
const { validateStockItems } = await import('../src/stock.ts');

const goodProduct = {
  id: 'MOB-1999',
  name: 'Test Phone',
  category: 'mobiles',
  pricePaise: 999900,
  mrpPaise: 1299900,
  stock: 5,
};

test('a complete new product has no problems', () => {
  assert.deepEqual(validateProductInput(goodProduct, { isNew: true }), []);
});

test('a new product id must look like a SKU', () => {
  const problems = validateProductInput({ ...goodProduct, id: 'phone one' }, { isNew: true });
  assert.ok(problems.some((problem) => problem.includes('MOB-1001')));
});

test('the price cannot be above the MRP', () => {
  const problems = validateProductInput({ ...goodProduct, pricePaise: 1500000 }, { isNew: true });
  assert.ok(problems.some((problem) => problem.includes('mrpPaise')));
});

test('stock must be a whole number, 0 or more', () => {
  assert.notDeepEqual(validateProductInput({ ...goodProduct, stock: -1 }, { isNew: true }), []);
  assert.notDeepEqual(validateProductInput({ ...goodProduct, stock: 2.5 }, { isNew: true }), []);
});

test('an unknown category is rejected', () => {
  const problems = validateProductInput({ ...goodProduct, category: 'books' }, { isNew: true });
  assert.ok(problems.some((problem) => problem.includes('category')));
});

test('an edit only checks the fields it sends', () => {
  assert.deepEqual(validateProductInput({ stock: 10 }, { isNew: false }), []);
  assert.deepEqual(validateProductInput({ active: false }, { isNew: false }), []);
});

test('a price below 1 rupee is refused on create and on edit', () => {
  const message = 'pricePaise must be a whole number, at least 100, which is 1 rupee';
  assert.deepEqual(validateProductInput({ ...goodProduct, pricePaise: 0 }, { isNew: true }), [message]);
  assert.deepEqual(validateProductInput({ ...goodProduct, pricePaise: 99 }, { isNew: true }), [message]);
  assert.deepEqual(validateProductInput({ ...goodProduct, pricePaise: 100 }, { isNew: true }), []);
  const stored = { pricePaise: 999900, mrpPaise: 1299900 };
  assert.deepEqual(validateProductInput({ pricePaise: 0 }, { isNew: false, stored }), [message]);
  assert.deepEqual(validateProductInput({ pricePaise: -5 }, { isNew: false, stored }), [message]);
});

test('an edit that hides a product saved with a lower price is not refused', () => {
  const stored = { pricePaise: 0, mrpPaise: 9900 };
  assert.deepEqual(validateProductInput({ active: false }, { isNew: false, stored }), []);
});

test('an edit compares a new price with the stored MRP, and a new MRP with the stored price', () => {
  const stored = { pricePaise: 50000, mrpPaise: 80000 };
  assert.deepEqual(validateProductInput({ pricePaise: 90000 }, { isNew: false, stored }), ['pricePaise cannot be more than mrpPaise']);
  assert.deepEqual(validateProductInput({ mrpPaise: 40000 }, { isNew: false, stored }), ['pricePaise cannot be more than mrpPaise']);
  assert.deepEqual(validateProductInput({ pricePaise: 70000 }, { isNew: false, stored }), []);
});

// A search filter as plain text, one list per word with a "field /pattern/" entry per field.
function searchParts(search: string): string[][] | null {
  const filter = searchFilter(search) as { $and: { $or: Record<string, RegExp>[] }[] } | null;
  return filter && filter.$and.map((word) => word.$or.map((choice) => Object.entries(choice).map(
    ([field, pattern]) => `${field} ${pattern}`,
  ).join()));
}

// True when every word of the search matches the text.
function matchesEveryWord(search: string, text: string): boolean {
  const filter = searchFilter(search) as { $and: { $or: Record<string, RegExp>[] }[] };
  return filter.$and.every((word) => word.$or.some((choice) => Object.values(choice).every((pattern) => pattern.test(text))));
}

test('a search needs every word, each in the name, brand or description', () => {
  assert.deepEqual(searchParts('men kurta'), [
    ['name /\\bmen/i', 'brand /\\bmen/i', 'description /\\bmen/i'],
    ['name /\\bkurta/i', 'brand /\\bkurta/i', 'description /\\bkurta/i'],
  ]);
});

test('a search matches its words in any order and in any case', () => {
  assert.ok(matchesEveryWord('men KURTA', 'Men Cotton Kurta'));
  assert.ok(matchesEveryWord('saree silk', 'Women Banarasi Silk Saree'));
  assert.ok(!matchesEveryWord('silk kurta', 'Men Cotton Kurta'));
});

test('a search word must start a word in the product', () => {
  assert.ok(!matchesEveryWord('men', 'Women Banarasi Silk Saree'));
  assert.ok(matchesEveryWord('kur', 'Men Cotton Kurta'));
  assert.ok(matchesEveryWord('cotton-blend', 'Men Cotton-blend Shirt'));
});

test('a search ignores extra spaces and has nothing to filter when blank', () => {
  assert.deepEqual(searchParts('  silk   saree  ')?.map((word) => word[0]), ['name /\\bsilk/i', 'name /\\bsaree/i']);
  assert.equal(searchFilter('   '), null);
  assert.equal(searchFilter(''), null);
});

test('a search treats regular expression characters as plain text', () => {
  assert.deepEqual(searchParts('.* (')?.map((word) => word[0]), ['name /\\.\\*/i', 'name /\\(/i']);
});

test('a search reads only the first 50 characters', () => {
  // The second word is cut to "b", the 50th character.
  assert.deepEqual(searchParts(`${'a'.repeat(48)} bcdef`)?.map((word) => word[0]), [`name /\\b${'a'.repeat(48)}/i`, 'name /\\bb/i']);
});

test('the API shape uses the SKU as id and builds the image URL', () => {
  // No highlights on purpose: products saved before that field existed still get a list.
  const stored = { ...goodProduct, _id: 'MOB-1999', image: 'MOB-1999.svg', active: true };
  const product = toApiProduct(stored as unknown as ProductDoc);
  assert.equal(product.id, 'MOB-1999');
  assert.equal(product.imageUrl, '/api/catalog/images/MOB-1999.svg');
  assert.deepEqual(product.highlights, []);
});

test('stock items need a product id and a positive whole quantity', () => {
  assert.equal(validateStockItems([{ productId: 'MOB-1001', quantity: 2 }]), null);
  assert.notEqual(validateStockItems([]), null);
  assert.notEqual(validateStockItems([{ productId: 'MOB-1001', quantity: 0 }]), null);
  assert.notEqual(validateStockItems([{ quantity: 1 }]), null);
});
