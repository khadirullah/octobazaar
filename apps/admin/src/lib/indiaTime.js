// India has one time zone, 5 hours 30 minutes ahead of UTC, with no daylight saving.
// A fixed offset is enough, so these helpers need no time zone data.
const INDIA_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

function twoDigits(number) {
  return String(number).padStart(2, '0');
}

// Turns an ISO time from the API into the text a datetime-local box shows,
// written in India time. "2026-12-04T18:30:00Z" becomes "2026-12-05T00:00".
// Returns an empty string when there is no time.
export function isoToIndiaInput(isoText) {
  if (!isoText) return '';
  const time = new Date(isoText);
  if (Number.isNaN(time.getTime())) return '';

  // Shift the instant by the offset, then read it as UTC to get India's wall clock.
  const india = new Date(time.getTime() + INDIA_OFFSET_MS);
  const year = String(india.getUTCFullYear()).padStart(4, '0');
  const date = `${year}-${twoDigits(india.getUTCMonth() + 1)}-${twoDigits(india.getUTCDate())}`;
  const clock = `${twoDigits(india.getUTCHours())}:${twoDigits(india.getUTCMinutes())}`;
  return `${date}T${clock}`;
}

// The opposite of isoToIndiaInput. Reads what staff picked in a datetime-local
// box as India time and returns the ISO time in UTC for the API.
// "2026-12-05T00:00" becomes "2026-12-04T18:30:00.000Z".
// Returns null when the text is not a full date and time.
export function indiaInputToIso(inputText) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(inputText || '');
  if (!match) return null;

  const [, year, month, day, hour, minute] = match.map(Number);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;

  // Date.UTC reads the years 0 to 99 as 1900 to 1999. setUTCFullYear takes the
  // year as written, so 0001 stays 0001.
  const asIfUtc = new Date(0);
  asIfUtc.setUTCFullYear(year, month - 1, day);
  asIfUtc.setUTCHours(hour, minute, 0, 0);
  // The date quietly rolls 31 February into March. Refuse dates that rolled over.
  if (asIfUtc.getUTCMonth() !== month - 1 || asIfUtc.getUTCDate() !== day) return null;

  return new Date(asIfUtc.getTime() - INDIA_OFFSET_MS).toISOString();
}

// The years the return deadline box takes. Staff use it to move a deadline to a
// time around now, so a year before 2000 is a typo, such as 0001. India has kept
// the same offset since 1945, so the fixed offset above is right for every year
// in this range.
export const FIRST_YEAR = 2000;
export const LAST_YEAR = 9999;

// One message for a datetime-local box whose year is out of range, or '' when
// the year is fine or there is no date yet. "0001-12-01T10:00" gets a message.
export function checkInputYear(inputText) {
  const match = /^(\d+)-/.exec(inputText || '');
  if (!match) return '';
  const year = Number(match[1]);
  if (year < FIRST_YEAR || year > LAST_YEAR) {
    return `Pick a year from ${FIRST_YEAR} to ${LAST_YEAR}. Check the year for a typo.`;
  }
  return '';
}

// One message for the return deadline box, or '' when it holds a full date and
// time in range. `unreadable` says the box holds a date it cannot read, which
// it reports as an empty value. The browser gives the same answer for a date
// typed only in part and for one that does not exist, such as 31/02, so one
// message covers both.
export function checkDeadlineInput(inputText, { unreadable = false } = {}) {
  const doesNotExist = 'This date does not exist or is not finished. Type a real date and a time.';
  if (unreadable) return doesNotExist;
  if (!inputText) return 'Pick a date and a time';
  const yearProblem = checkInputYear(inputText);
  if (yearProblem) return yearProblem;
  if (!indiaInputToIso(inputText)) return doesNotExist;
  return '';
}
