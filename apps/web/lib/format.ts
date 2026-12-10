// Text formats that give the same result on the server and in the browser (no local time zone), so the
// server render and the browser render agree. `formatAge` is the exception: it needs the current time,
// which only the browser gives (hooks/use-minute.ts).
const DATE_TIME = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
});

/** `9 Dec 2026, 17:15 UTC` */
export function formatUtc(iso: string): string {
  return `${DATE_TIME.format(new Date(iso))} UTC`;
}

const DATE = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

const TIME = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
});

/** `9 Dec 2026` (UTC date) */
export function formatUtcDate(iso: string): string {
  return DATE.format(new Date(iso));
}

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/** `9 Dec` (UTC date, no year) */
export function formatUtcDay(iso: string): string {
  return DAY.format(new Date(iso));
}

/**
 * The age of a time: `now`, `12 min ago`, `2 h ago`, `3 d ago`. Null after 7 days: the date says it
 * better then.
 */
export function formatAge(iso: string, nowMs: number): string | null {
  const minutes = Math.floor((nowMs - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return days < 7 ? `${days} d ago` : null;
}

/** A span of time in whole units, rounded down: `45 min`, `2 h`, `3 d`. */
export function formatDuration(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h`;
  return `${Math.floor(hours / 24)} d`;
}

/** `17:15 UTC` */
export function formatUtcTime(iso: string): string {
  return `${TIME.format(new Date(iso))} UTC`;
}

const NUMBER = new Intl.NumberFormat("en-GB");

export function formatCount(value: number): string {
  return NUMBER.format(value);
}

const REGION = new Intl.DisplayNames("en-GB", { type: "region", fallback: "code" });

/** `Kyiv, Ukraine`, `Germany` (not `Germany, DE`), `United Kingdom`. The country is an ISO 3166 code. */
export function formatPlace(placeName: string | null, country: string | null): string {
  let countryName = country;
  try {
    if (country) countryName = REGION.of(country) ?? country;
  } catch {
    // Not a region code: show it as it is.
  }
  if (!placeName) return countryName ?? "";
  if (!countryName || placeName.toLowerCase() === countryName.toLowerCase()) return placeName;
  return `${placeName}, ${countryName}`;
}

const COUNT_WORDS = [
  "no",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
];

/** A count for a sentence: a word up to twelve (`ten`), digits above (`196`). */
export function countWord(count: number): string {
  return COUNT_WORDS[count] ?? formatCount(count);
}

/** `1 article`, `2 articles` */
export function plural(count: number, one: string, many: string): string {
  return `${formatCount(count)} ${count === 1 ? one : many}`;
}
