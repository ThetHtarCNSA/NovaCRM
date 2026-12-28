import { z } from 'zod';

/** Longest accepted password; bounds argon2 work per request. */
export const PASSWORD_MAX_LENGTH = 256;
/** RFC 5321 limit for a full email address. */
export const EMAIL_MAX_LENGTH = 254;

/** Body of POST /auth/login (shared by the API and the web login form). */
export const loginRequestSchema = z.strictObject({
  email: z.string().trim().min(1).max(EMAIL_MAX_LENGTH).pipe(z.email()),
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
  /** true: persistent cookie for SESSION_REMEMBER_DAYS; false: browser-session cookie. */
  rememberMe: z.boolean().optional().default(false),
});

export type LoginRequest = z.input<typeof loginRequestSchema>;
export type LoginInput = z.output<typeof loginRequestSchema>;

/** Response of GET /auth/me (and POST /auth/login). */
export interface AuthMe {
  user: {
    id: string;
    email: string;
    firstName: string | null;
    lastName: string;
    timeZone: string;
  };
  tenant: { id: string; name: string; slug: string };
  profile: {
    id: string;
    apiName: string;
    labelJa: string;
    labelEn: string;
    isAdmin: boolean;
    /** May create and change ToDos and events (always true for admins). */
    editActivities: boolean;
    /** May export data as CSV (always true for admins). */
    exportData: boolean;
  };
  role: { id: string; apiName: string; labelJa: string; labelEn: string } | null;
  locale: 'ja' | 'en';
}
