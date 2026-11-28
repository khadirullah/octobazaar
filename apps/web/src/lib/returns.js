// What the order page says about returning an order.
//
// The orders service decides whether a return is allowed and sends it as
// canReturn. A rejected request does not end returns, only the window does.
// These helpers turn the order into words for the page.

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const longDate = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'Asia/Kolkata',
});

// "5 December 2026", in India time.
export function formatLongDate(isoText) {
  return isoText ? longDate.format(new Date(isoText)) : '';
}

// Whole days left until the window closes, rounded up, so 30 hours left is 2 days.
// Returns 0 once the window has closed.
export function daysLeft(endsAtIso, now = new Date()) {
  const remaining = new Date(endsAtIso).getTime() - now.getTime();
  return remaining > 0 ? Math.ceil(remaining / DAY_MS) : 0;
}

const time = new Intl.DateTimeFormat('en-IN', {
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
  timeZone: 'Asia/Kolkata',
});

// "5 December 2026, 6:30 pm", in India time. The window closes at the time of day
// the parcel was delivered, so the date alone is not enough.
export function formatDeadline(isoText) {
  if (!isoText) return '';
  const moment = new Date(isoText);
  return `${longDate.format(moment)}, ${time.format(moment)}`;
}

function count(amount, unit) {
  return amount === 1 ? `1 ${unit}` : `${amount} ${unit}s`;
}

// What is really left, rounded down, such as "6 days and 8 hours left".
export function timeLeftText(endsAtIso, now = new Date()) {
  const remaining = new Date(endsAtIso).getTime() - now.getTime();
  if (remaining <= 0) return 'no time left';
  const days = Math.floor(remaining / DAY_MS);
  const hours = Math.floor((remaining % DAY_MS) / HOUR_MS);
  if (days === 0) return hours === 0 ? 'less than an hour left' : `${count(hours, 'hour')} left`;
  return hours === 0 ? `${count(days, 'day')} left` : `${count(days, 'day')} and ${count(hours, 'hour')} left`;
}

// Every return request on the order, oldest first. Older orders from before
// the history existed have no list, so they count as having none.
export function returnRequests(order) {
  return Array.isArray(order.returnRequests) ? order.returnRequests : [];
}

export function latestReturnRequest(order) {
  const requests = returnRequests(order);
  return requests.length > 0 ? requests[requests.length - 1] : null;
}

const REQUEST_STATUS_LABELS = {
  PENDING: 'Waiting for review',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
};

export function returnRequestStatusLabel(status) {
  return REQUEST_STATUS_LABELS[status] || status;
}

// The badge colour for one request, matching the order status badges.
export function returnRequestTone(status) {
  if (status === 'APPROVED') return 'good';
  if (status === 'REJECTED') return 'bad';
  return 'waiting';
}

// One of four states for the return section of the order page.
//   open       the customer can ask for a return now, again after a rejection
//   reviewing  a request is waiting for the shop, so the form stays hidden
//   closed     the order was delivered and the window has passed
//   none       returns do not apply, for example the order has not arrived yet
//
// askAgain is true when the latest request was rejected, so the page can say
// "ask again" instead of "return this".
export function returnWindow(order, now = new Date()) {
  const endsAt = order.returnWindowEndsAt || null;
  const latest = latestReturnRequest(order);
  const askAgain = latest?.status === 'REJECTED';

  if (order.status === 'RETURN_REQUESTED') {
    return { state: 'reviewing', endsAt, daysLeft: 0, askAgain: false };
  }
  // canReturn was true when the page loaded. The deadline can pass while the page
  // stays open, and from then on the shop refuses a return.
  if (order.canReturn && endsAt && new Date(endsAt).getTime() > now.getTime()) {
    return { state: 'open', endsAt, daysLeft: daysLeft(endsAt, now), askAgain };
  }
  if (order.status === 'DELIVERED' && endsAt && daysLeft(endsAt, now) === 0) {
    return { state: 'closed', endsAt, daysLeft: 0, askAgain: false };
  }
  return { state: 'none', endsAt, daysLeft: 0, askAgain: false };
}

// How long the order page waits before it looks at the return window again: until
// the deadline, but at most a day. A browser fires a timer of more than about 24
// days at once, and an extended window can last longer than that.
export function msUntilNextCheck(endsAtIso, now = new Date()) {
  const remaining = new Date(endsAtIso).getTime() - now.getTime();
  return Math.min(Math.max(remaining, 0), DAY_MS);
}

// The start of the countdown line, before the date.
export function returnLeadText(askAgain) {
  return askAgain ? 'You can ask again until' : 'You can return this until';
}
