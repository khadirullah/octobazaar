import { describe, expect, it } from 'vitest';
import { orderStatusLabel, refundStatusLabel, statusTone, timelineSteps } from './status.js';

describe('status labels', () => {
  it('turns every order status into plain words', () => {
    expect(orderStatusLabel('PENDING_PAYMENT')).toBe('Waiting for payment');
    expect(orderStatusLabel('RETURN_REQUESTED')).toBe('Return requested');
    expect(orderStatusLabel('PAYMENT_FAILED')).toBe('Payment failed');
    expect(orderStatusLabel('OUT_FOR_DELIVERY')).toBe('Out for delivery');
  });

  it('shows an unknown status as it came', () => {
    expect(orderStatusLabel('ON_HOLD')).toBe('ON_HOLD');
  });

  it('labels refunds', () => {
    expect(refundStatusLabel('PENDING')).toBe('Refund in progress');
    expect(refundStatusLabel('REFUNDED')).toBe('Refunded');
  });

  it('groups statuses by colour', () => {
    expect(statusTone('DELIVERED')).toBe('good');
    expect(statusTone('CANCELLED')).toBe('bad');
    expect(statusTone('PENDING_PAYMENT')).toBe('waiting');
  });

  it('gives a parcel out for delivery its own colour', () => {
    expect(statusTone('OUT_FOR_DELIVERY')).toBe('transit');
    expect(statusTone('SHIPPED')).toBe('good');
  });
});

describe('timelineSteps', () => {
  const placed = '2026-11-28T10:00:00Z';

  it('shows the steps still ahead for a new paid order', () => {
    const steps = timelineSteps({ status: 'PAID', createdAt: placed, paidAt: placed, refundStatus: 'NONE' });
    expect(steps.map((step) => [step.label, step.done])).toEqual([
      ['Order placed', true],
      ['Paid', true],
      ['Shipped', false],
      ['Out for delivery', false],
      ['Delivered', false],
    ]);
  });

  it('marks out for delivery done once the parcel is on its way', () => {
    const steps = timelineSteps({
      status: 'OUT_FOR_DELIVERY',
      createdAt: placed,
      paidAt: placed,
      shippedAt: placed,
      outForDeliveryAt: placed,
      refundStatus: 'NONE',
    });
    expect(steps.map((step) => [step.label, step.done])).toEqual([
      ['Order placed', true],
      ['Paid', true],
      ['Shipped', true],
      ['Out for delivery', true],
      ['Delivered', false],
    ]);
  });

  it('stops after a failed payment', () => {
    const steps = timelineSteps({ status: 'PAYMENT_FAILED', createdAt: placed, cancelledAt: placed, refundStatus: 'NONE' });
    expect(steps.map((step) => step.label)).toEqual(['Order placed', 'Payment failed']);
  });

  it('shows a cancel and its refund instead of shipping', () => {
    const steps = timelineSteps({
      status: 'CANCELLED',
      createdAt: placed,
      paidAt: placed,
      cancelledAt: placed,
      refundStatus: 'REFUNDED',
      refundedAt: placed,
    });
    expect(steps.map((step) => step.label)).toEqual(['Order placed', 'Paid', 'Cancelled', 'Refunded']);
  });

  it('shows a return that is waiting for its refund', () => {
    const steps = timelineSteps({
      status: 'RETURNED',
      createdAt: placed,
      paidAt: placed,
      shippedAt: placed,
      outForDeliveryAt: placed,
      deliveredAt: placed,
      returnRequestedAt: placed,
      returnedAt: placed,
      refundStatus: 'PENDING',
    });
    expect(steps.map((step) => step.label)).toEqual([
      'Order placed',
      'Paid',
      'Shipped',
      'Out for delivery',
      'Delivered',
      'Return requested',
      'Returned',
      'Refund in progress',
    ]);
  });

  it('shows every return request and each rejection', () => {
    const placed = '2026-11-20T06:30:00Z';
    const order = {
      status: 'DELIVERED',
      createdAt: placed,
      paidAt: placed,
      shippedAt: placed,
      outForDeliveryAt: placed,
      deliveredAt: placed,
      refundStatus: 'NONE',
      returnRequests: [
        { id: '1', status: 'REJECTED', requestedAt: placed, decidedAt: placed },
        { id: '2', status: 'REJECTED', requestedAt: placed, decidedAt: placed },
      ],
    };
    const labels = timelineSteps(order).map((step) => step.label);
    expect(labels.filter((label) => label === 'Return requested')).toHaveLength(2);
    expect(labels.filter((label) => label === 'Return rejected')).toHaveLength(2);
  });
});
