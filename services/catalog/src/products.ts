import type { Filter } from 'mongodb';
import { config } from './config.ts';
import type { ProductDoc } from './types.ts';

export const CATEGORIES = [
  { id: 'mobiles', name: 'Mobiles' },
  { id: 'tvs', name: 'TVs' },
  { id: 'fashion', name: 'Fashion' },
];

export const CATEGORY_IDS: string[] = CATEGORIES.map((category) => category.id);

// The lowest price a product can have, 1 rupee. A price of 0 would give the item away.
export const MIN_PRICE_PAISE = 100;

// Searches read at most this many characters, so a pasted essay cannot build a huge query.
const MAX_SEARCH_LENGTH = 50;

export function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Finds the products that contain every word of the search, in any order, each
// word in the name, the brand or the description. So "men kurta" finds
// "Men Cotton Kurta". Each word must start a word in the product, so "men" does
// not find "Women", while a half typed "kur" still finds "Kurta". Returns null
// when the search has no words.
export function searchFilter(search: string): Filter<ProductDoc> | null {
  const words = search.slice(0, MAX_SEARCH_LENGTH).split(/\s+/).filter((word) => word !== '');
  if (words.length === 0) {
    return null;
  }
  return {
    $and: words.map((word) => {
      // A word boundary only means something before a letter or a digit.
      const wordStart = /^\w/.test(word) ? '\\b' : '';
      const pattern = new RegExp(`${wordStart}${escapeRegex(word)}`, 'i');
      return { $or: [{ name: pattern }, { brand: pattern }, { description: pattern }] };
    }),
  };
}

// What an admin may send when adding or editing a product. Nothing is trusted yet.
export type ProductInput = Record<string, unknown> & {
  id?: unknown;
  name?: unknown;
  category?: unknown;
  pricePaise?: unknown;
  mrpPaise?: unknown;
  stock?: unknown;
  active?: unknown;
  highlights?: unknown;
};

// Shapes a MongoDB document into what the API returns.
// The _id is the SKU, such as MOB-1001, so it doubles as a readable product id.
export function toApiProduct(doc: ProductDoc) {
  return {
    id: doc._id,
    name: doc.name,
    brand: doc.brand,
    category: doc.category,
    description: doc.description,
    highlights: doc.highlights || [],
    pricePaise: doc.pricePaise,
    mrpPaise: doc.mrpPaise,
    stock: doc.stock,
    active: doc.active,
    imageUrl: config.imageBaseUrl + doc.image,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

// Checks the fields an admin sends when adding or editing a product. An edit
// checks only the fields it sends, and passes the stored product as `stored`.
// Returns a list of problems; an empty list means the input is fine.
export function validateProductInput(
  input: ProductInput,
  { isNew, stored }: { isNew: boolean; stored?: Pick<ProductDoc, 'pricePaise' | 'mrpPaise'> },
): string[] {
  const problems: string[] = [];

  if (isNew && !/^[A-Z]{2,5}-\d{3,6}$/.test(typeof input.id === 'string' ? input.id : '')) {
    problems.push('id must look like MOB-1001');
  }
  if (isNew || input.name !== undefined) {
    if (typeof input.name !== 'string' || input.name.trim().length < 3) {
      problems.push('name needs at least 3 characters');
    }
  }
  if (isNew || input.category !== undefined) {
    if (typeof input.category !== 'string' || !CATEGORY_IDS.includes(input.category)) {
      problems.push(`category must be one of ${CATEGORY_IDS.join(', ')}`);
    }
  }
  if (isNew || input.pricePaise !== undefined) {
    const price = input.pricePaise;
    if (typeof price !== 'number' || !Number.isInteger(price) || price < MIN_PRICE_PAISE) {
      problems.push(`pricePaise must be a whole number, at least ${MIN_PRICE_PAISE}, which is 1 rupee`);
    }
  }
  for (const field of ['mrpPaise', 'stock']) {
    if (isNew || input[field] !== undefined) {
      const value = input[field];
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
        problems.push(`${field} must be a whole number, 0 or more`);
      }
    }
  }
  // An edit may change only the price or only the MRP. Compare it with the stored value of the other one.
  const pricePaise = input.pricePaise ?? stored?.pricePaise;
  const mrpPaise = input.mrpPaise ?? stored?.mrpPaise;
  if (typeof pricePaise === 'number' && typeof mrpPaise === 'number'
    && Number.isInteger(pricePaise) && Number.isInteger(mrpPaise)) {
    if (pricePaise > mrpPaise) {
      problems.push('pricePaise cannot be more than mrpPaise');
    }
  }
  if (input.active !== undefined && typeof input.active !== 'boolean') {
    problems.push('active must be true or false');
  }
  if (input.highlights !== undefined && !Array.isArray(input.highlights)) {
    problems.push('highlights must be a list of strings');
  }

  return problems;
}

const EDITABLE_FIELDS = [
  'name', 'brand', 'category', 'description', 'highlights',
  'pricePaise', 'mrpPaise', 'stock', 'active', 'image',
];

export function pickEditableFields(input: ProductInput): Partial<ProductDoc> {
  const picked: Record<string, unknown> = {};
  for (const field of EDITABLE_FIELDS) {
    if (input[field] !== undefined) {
      picked[field] = input[field];
    }
  }
  return picked as Partial<ProductDoc>;
}
