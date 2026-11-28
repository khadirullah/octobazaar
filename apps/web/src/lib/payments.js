// Checkout empties the cart, and a declined card puts the items back a moment
// later. A shopper can leave the order page before the payment has an answer,
// so the cart follows that order by itself and refreshes the header count once.

export const CHECK_EVERY_MS = 2000;

// Payments answer within a few seconds. The limit stops an order that stays in
// PENDING_PAYMENT from being asked about for as long as the tab is open.
export const GIVE_UP_AFTER_MS = 60_000;

/**
 * Calls checkStatus every few seconds until the order is no longer
 * PENDING_PAYMENT, then calls onSettled once and stops.
 *
 * It also calls onSettled once when a check fails or the time limit passes,
 * so the count still catches up with whatever the cart holds by then.
 *
 * Returns a function that stops the checks without calling onSettled.
 */
export function followPendingPayment({
  checkStatus,
  onSettled,
  everyMs = CHECK_EVERY_MS,
  limitMs = GIVE_UP_AFTER_MS,
}) {
  const startedAt = Date.now();
  let timer = null;
  let stopped = false;

  async function check() {
    let stillPending;
    try {
      stillPending = (await checkStatus()) === 'PENDING_PAYMENT';
    } catch {
      // A missing order or an ended login would fail the same way every time,
      // so stop asking and let the cart load what it can.
      stillPending = false;
    }
    if (stopped) return;

    const timeLeft = Date.now() - startedAt < limitMs;
    if (stillPending && timeLeft) {
      timer = setTimeout(check, everyMs);
      return;
    }
    stopped = true;
    onSettled();
  }

  // The order page asked a moment ago, so the first check waits one round too.
  timer = setTimeout(check, everyMs);

  return function stop() {
    stopped = true;
    clearTimeout(timer);
  };
}
