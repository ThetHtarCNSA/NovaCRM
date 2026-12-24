import { z } from 'zod';
import { EMAIL_MAX_LENGTH, PASSWORD_MAX_LENGTH } from './auth';

export const PASSWORD_MIN_LENGTH = 8;
export const LAST_NAME_MAX_LENGTH = 80;
export const FIRST_NAME_MAX_LENGTH = 40;

export const USER_LOCALES = ['ja', 'en'] as const;
export type UserLocale = (typeof USER_LOCALES)[number];

export type UserStatus = 'active' | 'inactive' | 'locked';

const email = z.string().trim().min(1).max(EMAIL_MAX_LENGTH).pipe(z.email());
const lastName = z.string().trim().min(1).max(LAST_NAME_MAX_LENGTH);
/** Empty input means "no first name". */
const firstName = z
  .string()
  .trim()
  .max(FIRST_NAME_MAX_LENGTH)
  .nullable()
  .transform((v) => (v ? v : null));
const roleId = z
  .union([z.uuid(), z.literal('')])
  .nullable()
  .transform((v) => (v ? v : null));

/** Body of POST /users. */
export const createUserSchema = z.strictObject({
  email,
  lastName,
  firstName: firstName.optional().default(null),
  profileId: z.uuid(),
  roleId: roleId.optional().default(null),
  locale: z.enum(USER_LOCALES).optional().default('ja'),
  /** Initial password, set by the admin and handed to the user. */
  password: z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH),
});

/** Body of PATCH /users/:id: only the fields sent are changed. */
export const updateUserSchema = z.strictObject({
  email: email.optional(),
  lastName: lastName.optional(),
  firstName: firstName.optional(),
  profileId: z.uuid().optional(),
  roleId: roleId.optional(),
  locale: z.enum(USER_LOCALES).optional(),
});

export type CreateUserRequest = z.input<typeof createUserSchema>;
export type CreateUserInput = z.output<typeof createUserSchema>;
export type UpdateUserRequest = z.input<typeof updateUserSchema>;
export type UpdateUserInput = z.output<typeof updateUserSchema>;

/** One user in GET /users (and the response of the user write endpoints). */
export interface UserSummary {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string;
  status: UserStatus;
  locale: UserLocale;
  /** ISO 8601 (UTC) or null when the user has never logged in. */
  lastLoginAt: string | null;
  profile: { id: string; labelJa: string; labelEn: string; isAdmin: boolean };
  role: { id: string; labelJa: string; labelEn: string } | null;
}

/** One role in GET /roles. */
export interface RoleSummary {
  id: string;
  apiName: string;
  labelJa: string;
  labelEn: string;
  parentRoleId: string | null;
}

/** At most this many users per GET /users/lookup. */
export const USER_LOOKUP_LIMIT = 20;
export const USER_LOOKUP_QUERY_MAX_LENGTH = 100;

/**
 * One user of GET /users/lookup (the owner picker, for every signed-in user).
 * Deliberately only these three values: never add account data here.
 */
export interface UserLookupItem {
  id: string;
  name: string;
  /** Tells people with the same name apart: the role, or the email's local part. */
  secondary: string;
}
