// Return requests on an order. A customer can ask again after a rejection
// while the return window is open, so one order can have several.

// Every request, oldest first. Orders from before the history existed have
// no list, so they count as having none.
export function returnRequests(order) {
  return Array.isArray(order.returnRequests) ? order.returnRequests : [];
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

// How many earlier requests the shop turned down. Staff see this before
// deciding on a new one.
export function rejectedCount(order) {
  return returnRequests(order).filter((request) => request.status === 'REJECTED').length;
}
