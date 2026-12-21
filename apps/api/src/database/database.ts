import { type ColumnType, type Generated, Kysely, PostgresDialect } from 'kysely';
import { Pool } from 'pg';

/**
 * Kysely database schema. Tables are added here as migrations create them.
 * Dynamic record fields live in `records.data` (jsonb, Milestone 4).
 */

/** created_at / updated_at: set by the database (default + trigger). */
type Timestamp = ColumnType<Date, never, never>;

interface TenantScoped {
  id: Generated<string>;
  tenant_id: string;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface TenantsTable {
  id: Generated<string>;
  name: string;
  slug: string;
  status: Generated<'active' | 'suspended'>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface ProfilesTable extends TenantScoped {
  api_name: string;
  label_ja: string;
  label_en: string;
  description: string | null;
  is_admin: Generated<boolean>;
  is_system: Generated<boolean>;
}

export interface RolesTable extends TenantScoped {
  api_name: string;
  label_ja: string;
  label_en: string;
  parent_role_id: string | null;
}

export type UserStatus = 'active' | 'inactive' | 'locked';

export interface UsersTable extends TenantScoped {
  email: string;
  last_name: string;
  first_name: string | null;
  profile_id: string;
  role_id: string | null;
  password_hash: string | null;
  status: Generated<UserStatus>;
  failed_login_count: Generated<number>;
  /** Temporary lock after too many failed logins (null = not locked). */
  locked_until: Date | null;
  last_login_at: Date | null;
  locale: Generated<'ja' | 'en'>;
  time_zone: Generated<string>;
}

export interface ObjectDefinitionsTable extends TenantScoped {
  api_name: string;
  label_ja: string;
  label_en: string;
  plural_ja: string;
  plural_en: string;
  description: string | null;
  is_custom: Generated<boolean>;
}

export interface ObjectPermissionsTable extends TenantScoped {
  profile_id: string;
  object_id: string;
  can_read: Generated<boolean>;
  can_create: Generated<boolean>;
  can_edit: Generated<boolean>;
  can_delete: Generated<boolean>;
}

export interface FieldPermissionsTable extends TenantScoped {
  profile_id: string;
  field_id: string;
  visible: Generated<boolean>;
  read_only: Generated<boolean>;
}

export interface SessionsTable extends TenantScoped {
  user_id: string;
  /** SHA-256 of the session token (32 bytes). */
  token_hash: Buffer;
  expires_at: Date;
  last_seen_at: Date | null;
  ip_address: string | null;
  user_agent: string | null;
}

export interface Database {
  tenants: TenantsTable;
  profiles: ProfilesTable;
  roles: RolesTable;
  users: UsersTable;
  object_definitions: ObjectDefinitionsTable;
  object_permissions: ObjectPermissionsTable;
  field_permissions: FieldPermissionsTable;
  sessions: SessionsTable;
}

export function createDatabase(connectionString: string, maxConnections = 10): Kysely<Database> {
  return new Kysely<Database>({
    dialect: new PostgresDialect({
      pool: new Pool({ connectionString, max: maxConnections }),
    }),
  });
}
