// What the services say about one-time codes, read so the "Send a new code" button
// agrees with them.
//
// The users and payments services allow a new code once the last one is a minute
// old. A code that has expired, is used up or is missing gets a message that ends
// "Ask for a new one" or "ask for a new code". A new code asked for too soon gets
// "Wait 42 seconds before asking for a new code".

// True when the message tells the shopper to ask for a new code.
export function asksForNewCode(message) {
  return /ask for a new (code|one)/i.test(message || '');
}

// The seconds a "Wait 42 seconds" message asks for, or 0 when it asks for none.
export function secondsToWait(message) {
  const match = /wait (\d+) seconds?/i.exec(message || '');
  return match ? Number(match[1]) : 0;
}
