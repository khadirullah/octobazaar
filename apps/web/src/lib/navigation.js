// Where to go after logging in. Only paths inside this app are allowed, so a
// link such as /login?next=https://evil.example cannot send the shopper away.
export function safeNextPath(next, fallback = '/') {
  if (typeof next !== 'string') return fallback;
  if (!next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return fallback;
  return next;
}
