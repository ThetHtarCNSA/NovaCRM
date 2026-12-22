/**
 * Runtime value helpers of the formula engine.
 *
 * Inside the evaluator values are plain JS values, chosen by the node's type:
 *   number   → number
 *   text     → string ("" and null are both blank)
 *   boolean  → boolean
 *   date     → number of days since 1970-01-01 (a civil date, no time zone)
 *   datetime → epoch milliseconds (UTC)
 *   time     → milliseconds since midnight
 *   picklist → the stored picklist value api_name
 *   blank    → null
 */

export const MS_PER_DAY = 86_400_000;

/** Default time zone for TODAY() and TEXT(datetime) (CLAUDE.md §10). */
export const DEFAULT_FORMULA_TIME_ZONE = 'Asia/Tokyo';

/**
 * Removes binary floating point noise from arithmetic results
 * (0.1 + 0.2 → 0.3) by keeping 15 significant digits.
 */
export function tidyNumber(value: number): number {
  if (!Number.isFinite(value) || value === 0) return value;
  return Number(value.toPrecision(15));
}

/** Rounds half away from zero (Salesforce ROUND), also for negative digits. */
export function roundHalfUp(value: number, digits: number): number {
  if (!Number.isFinite(value)) return value;
  const d = Math.trunc(digits);
  const sign = value < 0 ? -1 : 1;
  const abs = Math.abs(tidyNumber(value));
  // Shortest decimal form of the number ("1.005"); tiny numbers come as "1e-7".
  const digitsText = String(abs).includes('e') ? abs.toFixed(20) : String(abs);
  // Shift with exponent notation instead of multiplying (1.005 * 100 = 100.49999…).
  const shifted = Number(`${digitsText}e${d}`);
  // Already an integer at this precision (or too large to have decimals): keep it.
  if (!Number.isFinite(shifted) || shifted >= Number.MAX_SAFE_INTEGER) return value;
  const rounded = Math.round(shifted);
  return sign * Number(`${rounded}e${-d}`) || 0;
}

// --- Dates -----------------------------------------------------------------

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_PATTERN = /^(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/;

/** 'YYYY-MM-DD' → days since epoch, or null when not a real date. */
export function parseDate(text: string): number | null {
  const m = DATE_PATTERN.exec(text);
  if (!m) return null;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const ms = Date.UTC(year, month - 1, day);
  const back = new Date(ms);
  if (back.getUTCFullYear() !== year || back.getUTCMonth() !== month - 1) return null;
  if (back.getUTCDate() !== day) return null;
  return ms / MS_PER_DAY;
}

/** Years a date may have (as stored: 4-digit years). */
export function isDateInRange(days: number): boolean {
  if (!Number.isFinite(days)) return false;
  const year = new Date(days * MS_PER_DAY).getUTCFullYear();
  return year >= 1 && year <= 9999;
}

export function formatDate(days: number): string {
  return new Date(days * MS_PER_DAY).toISOString().slice(0, 10);
}

export function dateParts(days: number): { year: number; month: number; day: number } {
  const d = new Date(days * MS_PER_DAY);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

/** ISO 8601 string or Date → epoch ms, or null. */
export function parseDateTime(value: unknown): number | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.getTime();
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(value)) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

export function formatDateTime(ms: number): string {
  return new Date(ms).toISOString();
}

/** 'HH:mm', 'HH:mm:ss' or 'HH:mm:ss.SSS' → ms since midnight, or null. */
export function parseTime(text: string): number | null {
  const m = TIME_PATTERN.exec(text);
  if (!m) return null;
  const [h, min, s] = [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)];
  const ms = Number((m[4] ?? '0').padEnd(3, '0'));
  if (h > 23 || min > 59 || s > 59) return null;
  return ((h * 60 + min) * 60 + s) * 1000 + ms;
}

export function formatTime(ms: number): string {
  const total = ((Math.round(ms) % MS_PER_DAY) + MS_PER_DAY) % MS_PER_DAY;
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  const h = Math.floor(total / 3_600_000);
  const m = Math.floor((total % 3_600_000) / 60_000);
  const s = Math.floor((total % 60_000) / 1000);
  return `${pad(h)}:${pad(m)}:${pad(s)}.${pad(total % 1000, 3)}`;
}

/** Calendar date and wall-clock time of an instant in a time zone. */
function zonedParts(ms: number, timeZone: string): Record<string, string> {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(ms));
  return Object.fromEntries(parts.map((p) => [p.type, p.value]));
}

/** Today's date in the time zone, as days since epoch. */
export function todayIn(nowMs: number, timeZone: string): number {
  const p = zonedParts(nowMs, timeZone);
  return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day)) / MS_PER_DAY;
}

/** 'YYYY-MM-DD HH:mm:ss' in the time zone (TEXT of a date/time). */
export function formatDateTimeIn(ms: number, timeZone: string): string {
  const p = zonedParts(ms, timeZone);
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

/** TEXT(number): plain digits, no thousands separators, no exponent for normal values. */
export function formatNumber(value: number): string {
  const n = tidyNumber(value);
  if (Math.abs(n) >= 1e21 || (n !== 0 && Math.abs(n) < 1e-6)) {
    return n.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 20 });
  }
  return String(n);
}
