import { describe, expect, it } from 'vitest';
import { asksForNewCode, secondsToWait } from './otp.js';

describe('asksForNewCode', () => {
  it('spots the messages that send the shopper to the new code button', () => {
    expect(asksForNewCode('This code has expired. Ask for a new one.')).toBe(true);
    expect(asksForNewCode('No code is waiting. Ask for a new one.')).toBe(true);
    expect(asksForNewCode('Too many wrong tries. Ask for a new code.')).toBe(true);
    expect(asksForNewCode('Wrong code. That was the last try, so ask for a new code.')).toBe(true);
    expect(asksForNewCode('This OTP has expired. Ask for a new code.')).toBe(true);
  });

  it('leaves other messages alone', () => {
    expect(asksForNewCode('Wrong code. 4 tries left.')).toBe(false);
    expect(asksForNewCode('This card token has expired. Enter the card again.')).toBe(false);
    expect(asksForNewCode('')).toBe(false);
    expect(asksForNewCode(undefined)).toBe(false);
  });
});

describe('secondsToWait', () => {
  it('reads the wait from both services', () => {
    expect(secondsToWait('Wait 42 seconds before asking for a new code.')).toBe(42);
    expect(secondsToWait('Wait 1 seconds before asking for a new code')).toBe(1);
  });

  it('is 0 when the message asks for no wait', () => {
    expect(secondsToWait('We could not send the code email. Try again in a minute.')).toBe(0);
    expect(secondsToWait(undefined)).toBe(0);
  });
});
