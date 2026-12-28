import { z } from 'zod';

/** GET /tenant-settings (every signed-in user), PUT (admins): 設定 > 会計年度. */
export interface TenantSettings {
  /** 1–12: the month a fiscal year starts in. */
  fiscalYearStartMonth: number;
}

export const tenantSettingsSchema = z.strictObject({
  fiscalYearStartMonth: z.number().int().min(1).max(12),
});
