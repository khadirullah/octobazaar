import { describe, expect, it } from 'vitest';
import { quoteAtSentenceEnd } from './quotes.js';

describe('quoteAtSentenceEnd', () => {
  it('adds the full stop after the quote when the reason has none', () => {
    expect(quoteAtSentenceEnd('Changed my mind')).toBe('"Changed my mind".');
  });

  it('adds nothing when the reason already ends with a full stop', () => {
    expect(quoteAtSentenceEnd('Out of stock at the warehouse, sorry for the trouble.')).toBe(
      '"Out of stock at the warehouse, sorry for the trouble."',
    );
  });

  it('adds nothing after a question mark, an exclamation mark or an ellipsis', () => {
    expect(quoteAtSentenceEnd('Did you mean the blue one?')).toBe('"Did you mean the blue one?"');
    expect(quoteAtSentenceEnd('Tag removed!')).toBe('"Tag removed!"');
    expect(quoteAtSentenceEnd('We waited...')).toBe('"We waited..."');
    expect(quoteAtSentenceEnd('We waited…')).toBe('"We waited…"');
  });

  it('looks past spaces at the end', () => {
    expect(quoteAtSentenceEnd('  Moved to support.  ')).toBe('"Moved to support."');
    expect(quoteAtSentenceEnd('Wrong size  ')).toBe('"Wrong size".');
  });

  it('treats a full stop inside the reason like any other letter', () => {
    expect(quoteAtSentenceEnd('Sent to No. 12 by mistake')).toBe('"Sent to No. 12 by mistake".');
  });
});
