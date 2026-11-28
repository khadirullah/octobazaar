import { describe, expect, it } from 'vitest';
import { checkDeadlineInput, checkInputYear, indiaInputToIso, isoToIndiaInput } from './indiaTime.js';

describe('isoToIndiaInput', () => {
  it('shows a UTC time as India wall clock time', () => {
    expect(isoToIndiaInput('2026-12-05T00:01:27.154Z')).toBe('2026-12-05T05:31');
  });

  it('moves to the next day at India midnight', () => {
    expect(isoToIndiaInput('2026-12-04T18:30:00Z')).toBe('2026-12-05T00:00');
    expect(isoToIndiaInput('2026-12-04T18:29:00Z')).toBe('2026-12-04T23:59');
  });

  it('crosses the year end', () => {
    expect(isoToIndiaInput('2026-12-31T18:30:00Z')).toBe('2027-01-01T00:00');
  });

  it('writes a year below 1000 with four digits, as the box needs', () => {
    expect(isoToIndiaInput('0001-12-01T04:30:00.000Z')).toBe('0001-12-01T10:00');
  });

  it('gives an empty string for a missing or broken time', () => {
    expect(isoToIndiaInput(null)).toBe('');
    expect(isoToIndiaInput('not a time')).toBe('');
  });
});

describe('indiaInputToIso', () => {
  it('reads the box as India time and returns UTC', () => {
    expect(indiaInputToIso('2026-12-05T05:30')).toBe('2026-12-05T00:00:00.000Z');
  });

  it('turns India midnight into the evening before in UTC', () => {
    expect(indiaInputToIso('2026-12-05T00:00')).toBe('2026-12-04T18:30:00.000Z');
    expect(indiaInputToIso('2027-01-01T00:00')).toBe('2026-12-31T18:30:00.000Z');
  });

  it('round trips with isoToIndiaInput', () => {
    const text = '2026-11-28T14:00';
    expect(isoToIndiaInput(indiaInputToIso(text))).toBe(text);
  });

  it('keeps the years 0 to 99 as written, not as 1900 to 1999', () => {
    expect(indiaInputToIso('0001-12-01T10:00')).toBe('0001-12-01T04:30:00.000Z');
    expect(indiaInputToIso('0099-06-15T05:30')).toBe('0099-06-15T00:00:00.000Z');
    expect(isoToIndiaInput(indiaInputToIso('0001-12-01T10:00'))).toBe('0001-12-01T10:00');
  });

  it('still refuses 29 February in a year 0 to 99 that is not a leap year', () => {
    expect(indiaInputToIso('0001-02-29T10:00')).toBeNull();
    expect(indiaInputToIso('0004-02-29T10:00')).toBe('0004-02-29T04:30:00.000Z');
  });

  it('refuses text that is not a full, real date and time', () => {
    expect(indiaInputToIso('')).toBeNull();
    expect(indiaInputToIso('2026-12-05')).toBeNull();
    expect(indiaInputToIso('2026-02-31T10:00')).toBeNull();
    expect(indiaInputToIso('2026-12-05T24:00')).toBeNull();
  });
});

describe('checkInputYear', () => {
  const message = 'Pick a year from 2000 to 9999. Check the year for a typo.';

  it('takes the years 2000 to 9999', () => {
    expect(checkInputYear('2000-01-01T00:00')).toBe('');
    expect(checkInputYear('2026-12-05T10:00')).toBe('');
    expect(checkInputYear('9999-12-31T23:59')).toBe('');
  });

  it('refuses a year typed wrong, such as 0001 or 1999', () => {
    expect(checkInputYear('0001-12-01T10:00')).toBe(message);
    expect(checkInputYear('0261-11-28T10:00')).toBe(message);
    expect(checkInputYear('1999-12-31T23:59')).toBe(message);
  });

  it('refuses a year with five digits', () => {
    expect(checkInputYear('20261-11-28T10:00')).toBe(message);
  });

  it('leaves an empty box to the date and time check', () => {
    expect(checkInputYear('')).toBe('');
    expect(checkInputYear(null)).toBe('');
  });
});

describe('checkDeadlineInput', () => {
  const doesNotExist = 'This date does not exist or is not finished. Type a real date and a time.';

  it('takes a full date and time in range', () => {
    expect(checkDeadlineInput('2026-12-05T18:30')).toBe('');
  });

  it('asks for a date when the box is empty', () => {
    expect(checkDeadlineInput('')).toBe('Pick a date and a time');
  });

  it('says the date does not exist when the box cannot read it, such as 31/02', () => {
    expect(checkDeadlineInput('', { unreadable: true })).toBe(doesNotExist);
    expect(checkDeadlineInput('2027-02-31T10:00')).toBe(doesNotExist);
  });

  it('keeps the year check', () => {
    expect(checkDeadlineInput('1999-01-01T10:00')).toBe('Pick a year from 2000 to 9999. Check the year for a typo.');
  });
});
