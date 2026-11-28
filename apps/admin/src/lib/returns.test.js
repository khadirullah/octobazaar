import { describe, expect, it } from 'vitest';
import { rejectedCount, returnRequestStatusLabel, returnRequestTone, returnRequests } from './returns.js';

describe('return requests', () => {
  const order = {
    returnRequests: [
      { id: '1', status: 'REJECTED', reason: 'Wrong size' },
      { id: '2', status: 'REJECTED', reason: 'Still the wrong size' },
      { id: '3', status: 'PENDING', reason: 'Colour is off' },
    ],
  };

  it('lists none for an order without history', () => {
    expect(returnRequests({})).toEqual([]);
    expect(rejectedCount({})).toBe(0);
  });

  it('keeps the requests oldest first', () => {
    expect(returnRequests(order).map((request) => request.id)).toEqual(['1', '2', '3']);
  });

  it('counts earlier rejections', () => {
    expect(rejectedCount(order)).toBe(2);
  });

  it('labels and colours each status', () => {
    expect(returnRequestStatusLabel('PENDING')).toBe('Waiting for review');
    expect(returnRequestStatusLabel('APPROVED')).toBe('Approved');
    expect(returnRequestStatusLabel('REJECTED')).toBe('Rejected');
    expect(returnRequestTone('PENDING')).toBe('waiting');
    expect(returnRequestTone('APPROVED')).toBe('good');
    expect(returnRequestTone('REJECTED')).toBe('bad');
  });
});
