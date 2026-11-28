// Shapes shared across the service. Types only, so Node can strip this file away.

// A product as stored in MongoDB. The _id is the SKU, such as MOB-1001.
export interface ProductDoc {
  _id: string;
  name: string;
  brand: string;
  category: string;
  description: string;
  highlights: string[];
  pricePaise: number;
  mrpPaise: number;
  stock: number;
  active: boolean;
  image: string;
  createdAt: Date;
  updatedAt: Date;
}

// The fields a product has in src/seed-data.ts, before the seed adds the rest.
export type SeedProduct = Pick<
  ProductDoc,
  '_id' | 'category' | 'brand' | 'name' | 'description' | 'highlights' | 'pricePaise' | 'mrpPaise' | 'stock'
>;

// One Kafka event already handled, kept so a repeat changes nothing.
export interface ProcessedEventDoc {
  _id: string;
  type: string;
  handledAt: Date;
}

// One line of an order, as orders sends it to reserve or release stock.
export interface StockItem {
  productId: string;
  quantity: number;
}

// The claims the users service puts in a login token.
export interface LoginUser {
  sub: string;
  email: string;
  role: 'customer' | 'admin';
}

// The outer shape of every event on order-events. See docs/events.md.
export interface OrderEvent {
  eventId: string;
  type: string;
  occurredAt: string;
  orderId: number;
  data: {
    items: Array<StockItem & { name: string; unitPricePaise: number }>;
  };
}
