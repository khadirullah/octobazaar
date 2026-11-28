import { products } from './db.ts';
import type { StockItem } from './types.ts';

export class OutOfStockError extends Error {
  readonly productId: string;

  constructor(productId: string) {
    super(`Not enough stock for ${productId}`);
    this.productId = productId;
  }
}

// What a reservation hands back to orders: the price at this moment, so the
// order keeps it even if an admin changes the price later.
export interface ReservedItem extends StockItem {
  name: string;
  unitPricePaise: number;
}

// Takes stock out for every item in an order, or for none of them.
//
// Each update only matches when enough stock is left, so two shoppers
// buying the last phone at the same moment cannot both get it.
// If one item fails, the items already taken are put back.
export async function reserveStock(items: StockItem[]): Promise<ReservedItem[]> {
  const reserved: ReservedItem[] = [];

  for (const item of items) {
    const updated = await products().findOneAndUpdate(
      { _id: item.productId, active: true, stock: { $gte: item.quantity } },
      { $inc: { stock: -item.quantity }, $set: { updatedAt: new Date() } },
      { returnDocument: 'after' },
    );

    if (!updated) {
      await releaseStock(reserved);
      throw new OutOfStockError(item.productId);
    }

    reserved.push({
      productId: updated._id,
      name: updated.name,
      quantity: item.quantity,
      unitPricePaise: updated.pricePaise,
    });
  }

  return reserved;
}

export async function releaseStock(items: StockItem[]): Promise<void> {
  for (const item of items) {
    await products().updateOne(
      { _id: item.productId },
      { $inc: { stock: item.quantity }, $set: { updatedAt: new Date() } },
    );
  }
}

// Checks the items sent to reserve or release before touching the database.
// The body comes straight from the network, so nothing about it is trusted yet.
export function validateStockItems(items: unknown): string | null {
  if (!Array.isArray(items) || items.length === 0) {
    return 'items must be a non-empty list';
  }
  for (const item of items as Array<Partial<StockItem>>) {
    if (typeof item?.productId !== 'string' || !Number.isInteger(item.quantity) || (item.quantity ?? 0) < 1) {
      return 'each item needs a productId and a quantity of 1 or more';
    }
  }
  return null;
}
