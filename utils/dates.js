// Calendar-date helpers. Dates are "YYYY-MM-DD" strings; all arithmetic is done in UTC
// on the date itself, so results never depend on the server's timezone.
const clock = require("./clock");

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 24 * 60 * 60 * 1000;

function toUtcMs(dateStr) {
  const m = DATE_RE.exec(dateStr);
  if (!m) throw new Error(`Invalid date: ${dateStr}`);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function fromUtcMs(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

function isValidDateStr(value) {
  if (typeof value !== "string") return false;
  const m = DATE_RE.exec(value);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 1970 || y > 9999) return false;
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

function addDays(dateStr, n) {
  return fromUtcMs(toUtcMs(dateStr) + n * DAY_MS);
}

// Whole calendar days from a to b (b - a). Negative if b is before a.
function daysBetween(a, b) {
  return Math.round((toUtcMs(b) - toUtcMs(a)) / DAY_MS);
}

// Nights occupied by a stay: [checkIn, checkOut). The checkout date is not a night.
function enumerateNights(checkIn, checkOut) {
  const nights = [];
  for (let d = checkIn; d < checkOut; d = addDays(d, 1)) nights.push(d);
  return nights;
}

// 0 = Sunday ... 5 = Friday, 6 = Saturday.
function dayOfWeek(dateStr) {
  return new Date(toUtcMs(dateStr)).getUTCDay();
}

function isValidTimezone(tz) {
  if (typeof tz !== "string" || tz.length === 0) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch (e) {
    return false;
  }
}

// Today's calendar date in an IANA timezone.
function todayInTz(tz, now = clock.now()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (type) => parts.find((p) => p.type === type).value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

// Normalise legacy Date values (stored by the old booking code as UTC midnight).
function toDateStr(value) {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "string" && isValidDateStr(value)) return value;
  if (typeof value === "string") {
    const parsed = new Date(value);
    if (!isNaN(parsed)) return parsed.toISOString().slice(0, 10);
  }
  return value;
}

module.exports = {
  isValidDateStr,
  addDays,
  daysBetween,
  enumerateNights,
  dayOfWeek,
  isValidTimezone,
  todayInTz,
  toDateStr,
};
