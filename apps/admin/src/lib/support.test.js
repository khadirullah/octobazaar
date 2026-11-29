import { describe, expect, it } from 'vitest';
import {
  categoryLabel,
  checkReply,
  lastMessageText,
  readFilters,
  statusTabs,
  ticketListQuery,
  ticketStatusLabel,
  ticketStatusTone,
  timeAgo,
} from './support.js';

describe('labels', () => {
  it('names every status and category', () => {
    expect(ticketStatusLabel('OPEN')).toBe('Needs a reply');
    expect(ticketStatusLabel('ANSWERED')).toBe('Answered');
    expect(ticketStatusLabel('CLOSED')).toBe('Closed');
    expect(categoryLabel('return')).toBe('Return or refund');
    expect(categoryLabel('mystery')).toBe('mystery');
  });

  it('marks a ticket waiting on staff with the waiting colour', () => {
    expect(ticketStatusTone('OPEN')).toBe('waiting');
    expect(ticketStatusTone('ANSWERED')).toBe('good');
    expect(ticketStatusTone('CLOSED')).toBe('neutral');
  });
});

describe('filters', () => {
  it('reads good filters from the address and drops values the service would refuse', () => {
    expect(readFilters(new URLSearchParams('status=OPEN&category=delivery&page=3'))).toEqual({
      status: 'OPEN',
      category: 'delivery',
      page: 3,
    });
    expect(readFilters(new URLSearchParams('status=open&category=refund&page=-2'))).toEqual({
      status: '',
      category: '',
      page: 1,
    });
    expect(readFilters(new URLSearchParams('page=1.5')).page).toBe(1);
  });

  it('leaves empty filters out of the query', () => {
    expect(ticketListQuery({ status: '', category: '', page: 1 })).toBe('page=1&pageSize=20');
    expect(ticketListQuery({ status: 'CLOSED', category: 'payment', page: 2 })).toBe(
      'page=2&pageSize=20&status=CLOSED&category=payment',
    );
  });

  it('puts the counts on the status buttons once they arrive', () => {
    expect(statusTabs(null).map((tab) => tab.count)).toEqual([null, null, null, null]);
    expect(statusTabs({ open: 2, answered: 5, closed: 9, total: 16 })).toEqual([
      { value: '', label: 'All', count: 16 },
      { value: 'OPEN', label: 'Needs a reply', count: 2 },
      { value: 'ANSWERED', label: 'Answered', count: 5 },
      { value: 'CLOSED', label: 'Closed', count: 9 },
    ]);
  });
});

describe('checkReply', () => {
  it('counts characters after the spaces at the ends', () => {
    expect(checkReply('')).toBe('Write a reply of at least 2 characters');
    expect(checkReply('  a ')).toBe('Write a reply of at least 2 characters');
    expect(checkReply('Hi')).toBe('');
    expect(checkReply('₹'.repeat(4000))).toBe('');
    expect(checkReply('a'.repeat(4001))).toBe('A reply can be 4000 characters at most');
  });
});

describe('timeAgo and lastMessageText', () => {
  const now = Date.parse('2026-11-29T12:00:00Z');

  it('rounds down to whole minutes, hours and days', () => {
    expect(timeAgo('2026-11-29T11:59:30Z', now)).toBe('just now');
    expect(timeAgo('2026-11-29T11:59:00Z', now)).toBe('1 minute ago');
    expect(timeAgo('2026-11-29T11:15:00Z', now)).toBe('45 minutes ago');
    expect(timeAgo('2026-11-29T09:00:00Z', now)).toBe('3 hours ago');
    expect(timeAgo('2026-11-28T11:00:00Z', now)).toBe('1 day ago');
    expect(timeAgo('2026-11-20T12:00:00Z', now)).toBe('9 days ago');
    expect(timeAgo('2026-11-29T12:05:00Z', now)).toBe('just now');
    expect(timeAgo(null, now)).toBe('');
  });

  it('says who wrote last', () => {
    expect(lastMessageText({ lastMessageFrom: 'customer', lastMessageAt: '2026-11-29T09:00:00Z' }, now)).toBe(
      'Customer wrote 3 hours ago',
    );
    expect(lastMessageText({ lastMessageFrom: 'staff', lastMessageAt: '2026-11-29T11:59:50Z' }, now)).toBe(
      'Staff wrote just now',
    );
  });
});
