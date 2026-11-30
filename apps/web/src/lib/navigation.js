// Where to go after logging in. Only paths inside this app are allowed, so a
// link such as /login?next=https://evil.example cannot send the shopper away.
export function safeNextPath(next, fallback = '/') {
  if (typeof next !== 'string') return fallback;
  if (!next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return fallback;
  return next;
}

// The page number from the address. Anything that is not a whole number of 1 or
// more, such as -1, 0, 2.5 or abc, counts as page 1. A list that reads -1 as is
// would show page 1 but hide what only page 1 shows, such as the home page banner.
export function readPage(searchParams) {
  const text = searchParams.get('page') || '';
  if (!/^\d+$/.test(text)) return 1;
  const page = Number(text);
  return page >= 1 ? page : 1;
}
