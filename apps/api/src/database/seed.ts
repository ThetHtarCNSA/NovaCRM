/**
 * Seeds the local demo tenant (idempotent: safe to run again).
 * Runs as the owner role (DATABASE_URL). LOCAL DEVELOPMENT ONLY.
 * Usage: npm run db:seed
 */
import { sql } from 'kysely';
import { hashPassword } from '../common/password';
import { getEnv } from '../config/env';
import {
  provisionTenant,
  STANDARD_OBJECTS,
  STANDARD_PROFILES,
} from '../modules/tenants/provision-tenant';
import { createDatabase } from './database';
import { seedSampleRecords } from './seed-records';
import { withTenant } from './tenant-context';

const DEMO_PASSWORD = 'demo1234';

/** Parent first: each role reports to the previous one. */
const ROLES = [
  { api_name: 'system_admin', label_ja: 'システム管理者', label_en: 'System Admin' },
  { api_name: 'sales_manager', label_ja: '営業マネージャー', label_en: 'Sales Manager' },
  { api_name: 'sales_rep', label_ja: '営業担当', label_en: 'Sales Rep' },
] as const;

const USERS = [
  {
    email: 'admin@example.co.jp',
    last_name: '管理者',
    first_name: '太郎',
    profile: 'system_administrator',
    role: 'system_admin',
  },
  {
    email: 'user@example.co.jp',
    last_name: '営業',
    first_name: '花子',
    profile: 'standard_user',
    role: 'sales_rep',
  },
  {
    email: 'readonly@example.co.jp',
    last_name: '参照',
    first_name: '次郎',
    profile: 'read_only',
    role: 'sales_rep',
  },
] as const;

async function main(): Promise<void> {
  if (getEnv().NODE_ENV === 'production') {
    throw new Error('db:seed creates demo users with a known password; refusing in production.');
  }
  const db = createDatabase(getEnv().DATABASE_URL);

  try {
    const tenant = await db
      .insertInto('tenants')
      .values({ name: 'Demo株式会社', slug: 'demo' })
      .onConflict((oc) => oc.column('slug').doUpdateSet({ name: 'Demo株式会社' }))
      .returning('id')
      .executeTakeFirstOrThrow();

    const passwordHash = await hashPassword(DEMO_PASSWORD);

    const recordCounts = await withTenant(db, tenant.id, async (trx) => {
      // Standard profiles, standard objects and default object permissions.
      const { profileIds, objectIds } = await provisionTenant(trx, tenant.id);

      const roleIds = new Map<string, string>();
      let parentId: string | null = null;
      for (const r of ROLES) {
        const row: { id: string } = await trx
          .insertInto('roles')
          .values({ tenant_id: tenant.id, parent_role_id: parentId, ...r })
          .onConflict((oc) =>
            oc.columns(['tenant_id', 'api_name']).doUpdateSet({
              label_ja: r.label_ja,
              label_en: r.label_en,
              parent_role_id: parentId,
            }),
          )
          .returning('id')
          .executeTakeFirstOrThrow();
        roleIds.set(r.api_name, row.id);
        parentId = row.id;
      }

      const userIds = new Map<string, string>();
      for (const u of USERS) {
        const profileId = profileIds.get(u.profile)!;
        const roleId = roleIds.get(u.role)!;
        const user = await trx
          .insertInto('users')
          .values({
            tenant_id: tenant.id,
            email: u.email,
            last_name: u.last_name,
            first_name: u.first_name,
            profile_id: profileId,
            role_id: roleId,
            password_hash: passwordHash,
          })
          .onConflict((oc) =>
            oc.expression(sql`lower(email)`).doUpdateSet({
              profile_id: profileId,
              role_id: roleId,
              password_hash: passwordHash,
              status: 'active',
              failed_login_count: 0,
            }),
          )
          .returning('id')
          .executeTakeFirstOrThrow();
        userIds.set(u.email, user.id);
      }

      // Sample accounts, contacts, leads and opportunities (skipped when present).
      return seedSampleRecords(trx, tenant.id, objectIds, {
        admin: userIds.get('admin@example.co.jp')!,
        rep: userIds.get('user@example.co.jp')!,
      });
    });

    console.log(`Seeded tenant "Demo株式会社" (${tenant.id})`);
    console.log(`  profiles: ${STANDARD_PROFILES.map((p) => p.label_en).join(', ')}`);
    console.log(`  objects:  ${STANDARD_OBJECTS.map((o) => o.label_en).join(', ')}`);
    console.log(`  roles:    ${ROLES.map((r) => r.label_en).join(' > ')}`);
    console.log(`  users:    ${USERS.map((u) => u.email).join(', ')} / ${DEMO_PASSWORD}`);
    const added = Object.entries(recordCounts).map(([o, n]) => `${o} ${n}`);
    console.log(`  records:  ${added.length > 0 ? added.join(', ') : 'already present (skipped)'}`);
  } catch (error) {
    console.error('Seed failed:', error);
    process.exitCode = 1;
  } finally {
    await db.destroy();
  }
}

void main();
