import { describe, expect, it } from 'vitest';
import { itemsSummary, nextShipmentAction, readShipmentFilters, shipmentStatusLabel, shipmentTone } from './shipping.js';

describe('shipment labels', () => {
  it('turns every shipment status into plain words', () => {
    expect(shipmentStatusLabel('READY_TO_SHIP')).toBe('Ready to ship');
    expect(shipmentStatusLabel('OUT_FOR_DELIVERY')).toBe('Out for delivery');
    expect(shipmentStatusLabel('LOST')).toBe('LOST');
  });

  it('colours a parcel on the road differently from one waiting or done', () => {
    expect(shipmentTone('READY_TO_SHIP')).toBe('waiting');
    expect(shipmentTone('OUT_FOR_DELIVERY')).toBe('transit');
    expect(shipmentTone('DELIVERED')).toBe('good');
    expect(shipmentTone('CANCELLED')).toBe('bad');
  });
});

describe('nextShipmentAction', () => {
  it('walks a shipment through ship, out for delivery and delivered', () => {
    expect(nextShipmentAction('READY_TO_SHIP')).toEqual({ label: 'Ship', path: 'ship', needsCourier: true });
    expect(nextShipmentAction('SHIPPED').path).toBe('out-for-delivery');
    expect(nextShipmentAction('OUT_FOR_DELIVERY').path).toBe('deliver');
  });

  it('offers nothing once a shipment is delivered or cancelled', () => {
    expect(nextShipmentAction('DELIVERED')).toBeNull();
    expect(nextShipmentAction('CANCELLED')).toBeNull();
  });
});

describe('itemsSummary', () => {
  it('lists each item with its quantity', () => {
    expect(
      itemsSummary([
        { name: 'Zentro Nova 5G', quantity: 1 },
        { name: 'Men Cotton Kurta', quantity: 2 },
      ]),
    ).toBe('Zentro Nova 5G × 1, Men Cotton Kurta × 2');
    expect(itemsSummary([])).toBe('');
  });
});

describe('readShipmentFilters', () => {
  it('reads a known status and the page', () => {
    expect(readShipmentFilters(new URLSearchParams('status=READY_TO_SHIP&page=3'))).toEqual({
      status: 'READY_TO_SHIP',
      page: 3,
    });
  });

  it('ignores a status the list does not know and a page that is not whole', () => {
    expect(readShipmentFilters(new URLSearchParams('status=nonsense&page=abc'))).toEqual({ status: '', page: 1 });
  });
});
