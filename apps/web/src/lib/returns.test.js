import { describe, expect, it } from 'vitest';
import {
  daysLeft,
  formatDeadline,
  formatLongDate,
  latestReturnRequest,
  msUntilNextCheck,
  returnLeadText,
  returnRequestStatusLabel,
  returnRequestTone,
  returnRequests,
  returnWindow,
  timeLeftText,
} from './returns.js';

const now = new Date('2026-11-28T06:30:00Z');

describe('daysLeft', () => {
  it('counts whole days, rounding part of a day up', () => {
    expect(daysLeft('2026-12-05T06:30:00Z', now)).toBe(7);
    expect(daysLeft('2026-11-29T12:30:00Z', now)).toBe(2);
    expect(daysLeft('2026-11-28T07:30:00Z', now)).toBe(1);
  });

  it('is 0 once the window has closed', () => {
    expect(daysLeft('2026-11-28T06:30:00Z', now)).toBe(0);
    expect(daysLeft('2026-11-20T06:30:00Z', now)).toBe(0);
  });

});

describe('timeLeftText', () => {
  it('rounds down and names days and hours', () => {
    // 6 days, 8 hours and 30 minutes before the deadline.
    expect(timeLeftText('2026-12-04T15:00:00Z', now)).toBe('6 days and 8 hours left');
    expect(timeLeftText('2026-12-05T06:30:00Z', now)).toBe('7 days left');
    expect(timeLeftText('2026-11-29T07:30:00Z', now)).toBe('1 day and 1 hour left');
  });

  it('counts hours on the last day', () => {
    expect(timeLeftText('2026-11-28T09:45:00Z', now)).toBe('3 hours left');
    expect(timeLeftText('2026-11-28T07:30:00Z', now)).toBe('1 hour left');
    expect(timeLeftText('2026-11-28T06:50:00Z', now)).toBe('less than an hour left');
  });

  it('says no time left once it has passed', () => {
    expect(timeLeftText('2026-11-28T06:30:00Z', now)).toBe('no time left');
  });
});

describe('formatDeadline', () => {
  it('writes the date and the time in India time', () => {
    expect(formatDeadline('2026-12-05T13:00:00Z')).toBe('5 December 2026, 6:30 pm');
    expect(formatDeadline('2026-12-04T20:00:00Z')).toBe('5 December 2026, 1:30 am');
  });
});

describe('formatLongDate', () => {
  it('writes the date in India time with the month in full', () => {
    expect(formatLongDate('2026-12-05T06:30:00Z')).toBe('5 December 2026');
    // 20:00 UTC is already the next day in India.
    expect(formatLongDate('2026-12-04T20:00:00Z')).toBe('5 December 2026');
  });
});

describe('returnWindow', () => {
  const delivered = { status: 'DELIVERED', returnWindowEndsAt: '2026-12-01T06:30:00Z' };

  it('is open while the service allows a return', () => {
    expect(returnWindow({ ...delivered, canReturn: true }, now)).toEqual({
      state: 'open',
      endsAt: '2026-12-01T06:30:00Z',
      daysLeft: 3,
      askAgain: false,
    });
  });

  it('stays open after a rejection and says ask again', () => {
    const rejected = {
      ...delivered,
      canReturn: true,
      returnRequests: [{ id: '1', status: 'REJECTED', reason: 'Wrong size', rejectionReason: 'Tag removed' }],
    };
    expect(returnWindow(rejected, now)).toMatchObject({ state: 'open', askAgain: true, daysLeft: 3 });
  });

  it('hides the form while a request waits for review', () => {
    const waiting = {
      ...delivered,
      status: 'RETURN_REQUESTED',
      canReturn: false,
      returnRequests: [{ id: '1', status: 'PENDING', reason: 'Wrong size' }],
    };
    expect(returnWindow(waiting, now).state).toBe('reviewing');
  });

  it('closes after the window even when an earlier request was rejected', () => {
    const late = new Date('2026-12-02T00:00:00Z');
    const rejected = { ...delivered, canReturn: false, returnRequests: [{ id: '1', status: 'REJECTED' }] };
    expect(returnWindow(rejected, late)).toMatchObject({ state: 'closed', askAgain: false });
  });

  it('is closed once a delivered order is past its last day', () => {
    const late = new Date('2026-12-02T00:00:00Z');
    expect(returnWindow({ ...delivered, canReturn: false }, late).state).toBe('closed');
  });

  it('closes when the deadline passes while the page is open', () => {
    // The order was loaded while returns were allowed, so canReturn is still true.
    const loadedOpen = { ...delivered, canReturn: true };
    expect(returnWindow(loadedOpen, new Date('2026-12-01T06:29:59Z')).state).toBe('open');
    expect(returnWindow(loadedOpen, new Date('2026-12-01T06:30:00Z')).state).toBe('closed');
  });

  it('does not apply before delivery', () => {
    expect(returnWindow({ status: 'SHIPPED', canReturn: false, returnWindowEndsAt: null }, now).state).toBe('none');
  });

  it('does not claim the window closed when a return was already asked for in time', () => {
    expect(returnWindow({ ...delivered, canReturn: false }, now).state).toBe('none');
  });
});

describe('msUntilNextCheck', () => {
  it('waits until the deadline', () => {
    expect(msUntilNextCheck('2026-11-28T06:30:45Z', now)).toBe(45_000);
  });

  it('checks again at once when the deadline has passed', () => {
    expect(msUntilNextCheck('2026-11-28T06:00:00Z', now)).toBe(0);
  });

  it('waits at most a day, because a browser fires a much longer timer at once', () => {
    expect(msUntilNextCheck('2027-01-28T06:30:00Z', now)).toBe(24 * 60 * 60 * 1000);
  });
});

describe('return requests', () => {
  const requests = [
    { id: '1', status: 'REJECTED', reason: 'Wrong size' },
    { id: '2', status: 'PENDING', reason: 'Still the wrong size' },
  ];

  it('lists none for an order without history', () => {
    expect(returnRequests({})).toEqual([]);
    expect(latestReturnRequest({})).toBeNull();
  });

  it('picks the newest request, which is the last one', () => {
    expect(latestReturnRequest({ returnRequests: requests }).id).toBe('2');
  });

  it('labels and colours each status', () => {
    expect(returnRequestStatusLabel('PENDING')).toBe('Waiting for review');
    expect(returnRequestStatusLabel('APPROVED')).toBe('Approved');
    expect(returnRequestStatusLabel('REJECTED')).toBe('Rejected');
    expect(returnRequestTone('APPROVED')).toBe('good');
    expect(returnRequestTone('REJECTED')).toBe('bad');
    expect(returnRequestTone('PENDING')).toBe('waiting');
  });

  it('says ask again only after a rejection', () => {
    expect(returnLeadText(true)).toBe('You can ask again until');
    expect(returnLeadText(false)).toBe('You can return this until');
  });
});
