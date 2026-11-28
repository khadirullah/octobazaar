// Labels and next steps for shipments. The shipping service owns these
// statuses and checks every move again, so this only drives the buttons.

import { readPage } from './navigation.js';

export const SHIPMENT_STATUS_LABELS = {
  READY_TO_SHIP: 'Ready to ship',
  SHIPPED: 'Shipped',
  OUT_FOR_DELIVERY: 'Out for delivery',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
};

export function shipmentStatusLabel(status) {
  return SHIPMENT_STATUS_LABELS[status] || status;
}

// Reads the Shipments filters from the page address. A status the list does
// not know, such as one from an old or hand edited link, is ignored, so the page
// shows every shipment instead of the service's message.
export function readShipmentFilters(searchParams) {
  const status = searchParams.get('status') || '';
  return {
    status: SHIPMENT_STATUS_LABELS[status] ? status : '',
    page: readPage(searchParams),
  };
}

// The same colour groups as order badges.
export function shipmentTone(status) {
  switch (status) {
    case 'READY_TO_SHIP':
      return 'waiting';
    case 'SHIPPED':
    case 'DELIVERED':
      return 'good';
    case 'OUT_FOR_DELIVERY':
      return 'transit';
    case 'CANCELLED':
      return 'bad';
    default:
      return 'neutral';
  }
}

// The one move a shipment can make next. Each matches an admin route in the
// shipping service. Shipping also needs a courier picked first.
const NEXT_ACTION = {
  READY_TO_SHIP: { label: 'Ship', path: 'ship', needsCourier: true },
  SHIPPED: { label: 'Mark out for delivery', path: 'out-for-delivery', needsCourier: false },
  OUT_FOR_DELIVERY: { label: 'Mark delivered', path: 'deliver', needsCourier: false },
};

export function nextShipmentAction(status) {
  return NEXT_ACTION[status] || null;
}

// "Zentro Nova 5G × 1, Men Cotton Kurta × 2"
export function itemsSummary(items) {
  return (items || []).map((item) => `${item.name} × ${item.quantity}`).join(', ');
}
