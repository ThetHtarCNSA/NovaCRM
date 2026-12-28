import { DEFAULT_TIME_ZONE } from './field-types';
import { formatDateTimeIn } from './formula/values';

/**
 * The tenant's time zone and "today", in one place. Everything that depends on
 * the calendar day (overdue ToDos, TODAY() in formulas, auto number date
 * tokens) must use these, never the server's or the browser's own zone.
 *
 * Every tenant is in Asia/Tokyo now. To make it a tenant setting, give
 * tenantTimeZone() the tenant (or its setting) and pass the result on.
 */
export function tenantTimeZone(): string {
  return DEFAULT_TIME_ZONE;
}

/** The calendar date ("YYYY-MM-DD") of an instant in the tenant's time zone. */
export function tenantDate(instant: Date, timeZone: string = tenantTimeZone()): string {
  return formatDateTimeIn(instant.getTime(), timeZone).slice(0, 10);
}

/** Today's date ("YYYY-MM-DD") in the tenant's time zone. */
export function tenantToday(now: Date = new Date(), timeZone: string = tenantTimeZone()): string {
  return tenantDate(now, timeZone);
}
