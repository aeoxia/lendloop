import { ConvexError } from "convex/values";

// Loan dates are calendar days ("YYYY-MM-DD"). The server compares them in UTC; a production
// build would store the neighbourhood's time zone and compare in it.
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function today(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

export function assertDay(value: string, field: string): string {
  if (!DAY.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) {
    throw new ConvexError(`${field} must be a date (YYYY-MM-DD).`);
  }
  return value;
}

// Browsers send the user's local day; UTC can be a day ahead of or behind it. Accepting one day
// of slack keeps "today" valid everywhere without letting real past dates through.
export function earliestStart(now = Date.now()): string {
  return today(now - 86_400_000);
}

// A loan counts as started from its start day, compared in UTC like every other date rule here.
// Before that it is a booking: it can still be cancelled and cannot be marked returned.
export function hasStarted(startDate: string, now = Date.now()): boolean {
  return startDate <= today(now);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export function overlaps(a: { startDate: string; endDate: string }, b: { startDate: string; endDate: string }) {
  return a.startDate <= b.endDate && b.startDate <= a.endDate;
}
