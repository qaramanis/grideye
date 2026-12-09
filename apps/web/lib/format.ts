// Text formats that give the same result on the server and in the browser (no local time zone and no
// "5 minutes ago"), so the server render and the browser render agree.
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

const NUMBER = new Intl.NumberFormat("en-GB");

export function formatCount(value: number): string {
  return NUMBER.format(value);
}

/** `1 article`, `2 articles` */
export function plural(count: number, one: string, many: string): string {
  return `${formatCount(count)} ${count === 1 ? one : many}`;
}
