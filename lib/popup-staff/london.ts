/**
 * Europe/London calendar days. Due dates are plain dates (YYYY-MM-DD), so
 * "tomorrow" is calendar arithmetic on the London date, not now + 24 hours —
 * which is what keeps it right across the clock changes.
 */

const fmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/London",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function londonDate(at: Date = new Date()): string {
  return fmt.format(at); // en-CA gives YYYY-MM-DD
}

export function addDays(ymd: string, days: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function nextLondonDay(at: Date = new Date()): string {
  return addDays(londonDate(at), 1);
}

export function isYmd(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  return addDays(s, 0) === s;
}
