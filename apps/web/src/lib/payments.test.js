import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHECK_EVERY_MS, GIVE_UP_AFTER_MS, followPendingPayment } from './payments.js';

// Answers the given statuses one per check, repeating the last one after that.
function statuses(...answers) {
  let index = 0;
  return vi.fn(async () => {
    const answer = answers[Math.min(index, answers.length - 1)];
    index += 1;
    if (answer instanceof Error) throw answer;
    return answer;
  });
}

describe('followPendingPayment', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('waits one round before the first check', async () => {
    const checkStatus = statuses('PAID');
    const onSettled = vi.fn();
    followPendingPayment({ checkStatus, onSettled });

    await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS - 1);
    expect(checkStatus).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(checkStatus).toHaveBeenCalledTimes(1);
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it('keeps checking while the payment is pending, then refreshes once and stops', async () => {
    const checkStatus = statuses('PENDING_PAYMENT', 'PENDING_PAYMENT', 'PAYMENT_FAILED');
    const onSettled = vi.fn();
    followPendingPayment({ checkStatus, onSettled });

    await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS * 2);
    expect(checkStatus).toHaveBeenCalledTimes(2);
    expect(onSettled).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS);
    expect(checkStatus).toHaveBeenCalledTimes(3);
    expect(onSettled).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS * 10);
    expect(checkStatus).toHaveBeenCalledTimes(3);
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it('treats every status after the payment as settled', async () => {
    for (const status of ['PAID', 'PAYMENT_FAILED', 'CANCELLED', 'SHIPPED']) {
      const onSettled = vi.fn();
      followPendingPayment({ checkStatus: statuses(status), onSettled });
      await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS);
      expect(onSettled).toHaveBeenCalledTimes(1);
    }
  });

  it('gives up at the time limit and still refreshes once', async () => {
    const checkStatus = statuses('PENDING_PAYMENT');
    const onSettled = vi.fn();
    followPendingPayment({ checkStatus, onSettled });

    await vi.advanceTimersByTimeAsync(GIVE_UP_AFTER_MS - 1);
    expect(onSettled).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(checkStatus).toHaveBeenCalledTimes(GIVE_UP_AFTER_MS / CHECK_EVERY_MS);

    await vi.advanceTimersByTimeAsync(GIVE_UP_AFTER_MS);
    expect(checkStatus).toHaveBeenCalledTimes(GIVE_UP_AFTER_MS / CHECK_EVERY_MS);
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it('stops after a failed check and refreshes once', async () => {
    const checkStatus = statuses('PENDING_PAYMENT', new Error('Please log in again.'));
    const onSettled = vi.fn();
    followPendingPayment({ checkStatus, onSettled });

    await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS * 5);
    expect(checkStatus).toHaveBeenCalledTimes(2);
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it('does nothing more once stopped', async () => {
    const checkStatus = statuses('PAID');
    const onSettled = vi.fn();
    const stop = followPendingPayment({ checkStatus, onSettled });

    stop();
    await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS * 5);
    expect(checkStatus).not.toHaveBeenCalled();
    expect(onSettled).not.toHaveBeenCalled();
  });

  it('ignores the answer of a check that was still running when stopped', async () => {
    let answer;
    const checkStatus = vi.fn(() => new Promise((resolve) => { answer = resolve; }));
    const onSettled = vi.fn();
    const stop = followPendingPayment({ checkStatus, onSettled });

    await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS);
    expect(checkStatus).toHaveBeenCalledTimes(1);
    stop();
    answer('PAID');
    await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS * 5);
    expect(onSettled).not.toHaveBeenCalled();
    expect(checkStatus).toHaveBeenCalledTimes(1);
  });
});
