import { describe, expect, it } from 'vitest';
import {
  REOPEN_DAYS,
  categoryLabel,
  checkNewTicket,
  checkReply,
  helpPathForOrder,
  messageCountLabel,
  messageCountText,
  nextStepText,
  orderChoiceText,
  orderIdFrom,
  ticketStatusLabel,
  ticketStatusTone,
} from './support.js';

const goodTicket = {
  subject: 'Where is my parcel?',
  category: 'delivery',
  orderId: '42',
  message: 'It has been five days.',
};

describe('labels', () => {
  it('names every status and category in plain words', () => {
    expect(ticketStatusLabel('OPEN')).toBe('Waiting for support');
    expect(ticketStatusLabel('ANSWERED')).toBe('Support replied');
    expect(ticketStatusLabel('CLOSED')).toBe('Closed');
    expect(categoryLabel('return')).toBe('A return or refund');
    expect(categoryLabel('unknown')).toBe('unknown');
  });

  it('colours a reply from support differently from a ticket still waiting', () => {
    expect(ticketStatusTone('OPEN')).toBe('waiting');
    expect(ticketStatusTone('ANSWERED')).toBe('transit');
    expect(ticketStatusTone('CLOSED')).toBe('neutral');
  });

  it('counts messages', () => {
    expect(messageCountLabel(1)).toBe('1 message');
    expect(messageCountLabel(3)).toBe('3 messages');
  });

  it('matches the 14 days the service allows for a reopen', () => {
    expect(REOPEN_DAYS).toBe(14);
  });
});

describe('orderIdFrom', () => {
  it('takes a plain order number from the address and drops anything else', () => {
    expect(orderIdFrom(new URLSearchParams('orderId=42'))).toBe('42');
    expect(orderIdFrom(new URLSearchParams('orderId=%2042%20'))).toBe('42');
    expect(orderIdFrom(new URLSearchParams('orderId=0'))).toBe('');
    expect(orderIdFrom(new URLSearchParams('orderId=42abc'))).toBe('');
    expect(orderIdFrom(new URLSearchParams(''))).toBe('');
  });

  it('builds the link the order page uses', () => {
    expect(helpPathForOrder('42')).toBe('/help/new?orderId=42');
  });
});

describe('checkNewTicket', () => {
  it('passes a good ticket, with or without an order', () => {
    expect(checkNewTicket(goodTicket)).toEqual({});
    expect(checkNewTicket({ ...goodTicket, orderId: '' })).toEqual({});
  });

  it('gives one message per field, the same limits as the service', () => {
    expect(checkNewTicket({ subject: 'Hi', category: '', orderId: 'x', message: 'a' })).toEqual({
      subject: 'Write at least 3 characters',
      category: 'Pick what your question is about',
      orderId: 'Pick one of your orders',
      message: 'Write at least 2 characters',
    });
    expect(checkNewTicket({ ...goodTicket, subject: 'a'.repeat(121) }).subject).toBe(
      'The subject can be 120 characters at most',
    );
    expect(checkNewTicket({ ...goodTicket, subject: 'Two\nlines' }).subject).toBe('Keep the subject on one line');
    expect(checkNewTicket({ ...goodTicket, message: '₹'.repeat(4000) })).toEqual({});
  });
});

describe('checkReply and messageCountText', () => {
  it('counts characters after the spaces at the ends', () => {
    expect(checkReply('  a  ')).toBe('Write at least 2 characters');
    expect(checkReply('ok')).toBe('');
    expect(checkReply('a'.repeat(4001))).toBe('The message can be 4000 characters at most');
    expect(messageCountText('  Thanks  ')).toBe('6 of 4000 characters');
    expect(messageCountText('a'.repeat(4002))).toBe('4002 of 4000 characters, 2 too many');
  });
});

describe('nextStepText', () => {
  it('tells the customer what happens next in each status', () => {
    expect(nextStepText({ status: 'OPEN' })).toMatch(/will reply here and by email/);
    expect(nextStepText({ status: 'ANSWERED' })).toBe('Support replied. If you need more help, reply below.');
    expect(
      nextStepText({ status: 'CLOSED', canReply: true, reopenUntil: '2026-12-13T10:00:00Z', closedAt: '2026-11-29T10:00:00Z' }),
    ).toBe('This ticket is closed. Reply by 13 Dec 2026, 3:30 pm to open it again.');
    expect(nextStepText({ status: 'CLOSED', canReply: false, closedAt: '2026-11-01T10:00:00Z' })).toBe(
      'This ticket closed on 1 Nov 2026. To ask again, open a new ticket.',
    );
  });
});

describe('orderChoiceText', () => {
  it('names the order, its date and its first item', () => {
    const order = {
      id: '42',
      createdAt: '2026-11-28T10:15:00Z',
      items: [{ name: 'Zentro Nova 5G' }, { name: 'Case' }, { name: 'Charger' }],
    };
    expect(orderChoiceText(order)).toBe('Order #42, 28 Nov 2026, Zentro Nova 5G and 2 more');
    expect(orderChoiceText({ ...order, items: [{ name: 'Zentro Nova 5G' }] })).toBe(
      'Order #42, 28 Nov 2026, Zentro Nova 5G',
    );
  });
});
