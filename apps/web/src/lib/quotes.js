// A reason written by staff or by a service, quoted at the end of a sentence on
// the page. The full stop goes after the closing quote, unless the reason
// already ends with its own full stop, question mark or exclamation mark. Then a
// second full stop after the quote would read as a typo.
//
//   quoteAtSentenceEnd('Changed my mind')            gives "Changed my mind".
//   quoteAtSentenceEnd('Sorry for the trouble.')     gives "Sorry for the trouble."

const SENTENCE_ENDINGS = ['.', '!', '?', '…'];

export function quoteAtSentenceEnd(text) {
  const reason = String(text ?? '').trim();
  const endsItsOwnSentence = SENTENCE_ENDINGS.some((mark) => reason.endsWith(mark));
  return endsItsOwnSentence ? `"${reason}"` : `"${reason}".`;
}
