// Where to go after logging in. Only paths inside this app are allowed, so a
// link such as /login?next=https://evil.example cannot send anyone away.
export function safeNextPath(next, fallback = '/') {
  if (typeof next !== 'string') return fallback;
  if (!next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return fallback;
  return next;
}

// True when two sets of address parameters hold the same names and values, in
// any order. A list page uses it to spot a filter or search that would leave the
// address as it is, because the list only loads again when the address changes.
export function sameSearch(first, second) {
  const sorted = (params) => {
    const copy = new URLSearchParams(params);
    copy.sort();
    return copy.toString();
  };
  return sorted(first) === sorted(second);
}

// True when the address asks for a page after the last one, such as page 99 of
// a list that has 5 pages. A list with no rows has no pages, so any page of it
// is simply empty.
export function isPastLastPage({ page, totalPages }) {
  return totalPages >= 1 && page > totalPages;
}

// The highest page number read from the address. No list here comes close, and
// some services fail on a number too big for them with a message meant for
// programmers.
export const MAX_PAGE = 100000;

// The page number from the address. Anything that is not a whole number from 1
// to MAX_PAGE, such as 1.5, 0, -1 or abc, counts as page 1, because the
// services refuse those with a message staff cannot act on.
export function readPage(searchParams) {
  const text = searchParams.get('page') || '';
  if (!/^\d+$/.test(text)) return 1;
  const page = Number(text);
  return page >= 1 && page <= MAX_PAGE ? page : 1;
}

// The page number as the address should show it. A bad value such as 1.5 or abc
// counts as page 1, and the address then leaves the page out, because a list
// with no page number in its address shows page 1.
export function pageForAddress(searchParams) {
  const page = readPage(searchParams);
  if (page === 1 && searchParams.get('page') !== '1') return '';
  return String(page);
}

// The address a list page should show, or null when it already shows it.
// `used` holds every value the page reads from the address, by name, as the
// text the page actually uses, or '' for a value it ignored. A list page ignores
// a value it cannot use, such as ?status=nonsense from an old or hand edited
// link, and shows the whole list. Without this, the address would still say
// "nonsense" above a list that is not filtered at all. Names the page does not
// read at all, such as a typo like ?sttaus=PAID, are left out for the same reason.
export function tidyAddress(searchParams, used) {
  const tidy = new URLSearchParams();
  for (const [name, value] of Object.entries(used)) {
    if (value !== '') tidy.set(name, value);
  }
  return sameSearch(tidy, searchParams) ? null : tidy;
}
