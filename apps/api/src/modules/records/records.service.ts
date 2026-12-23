import { Injectable } from '@nestjs/common';
import {
  defaultFieldValue,
  FIELD_TYPES,
  formatFieldValue,
  formatUserName,
  maskEncryptedValue,
  type NavigationTab,
  type ObjectAction,
  pickListColumns,
  type RecordDescribeField,
  type RecordDetail,
  type RecordFieldValue,
  type RecordListResponse,
  type RecordLocale,
  type RecordObjectDescribe,
  type RecordRelatedObject,
  type RecordWriteInput,
  SORTABLE_FIELD_TYPES,
  validateFieldValue,
} from '@novacrm/shared';
import { sql, type Selectable, type Transaction } from 'kysely';
import { AppError, type FieldError } from '../../common/app-error';
import type { AuthContext } from '../../common/http';
import type { Database, RecordsTable } from '../../database/database';
import { TenantDbService } from '../../database/tenant-db.service';
import { findObjectOrNull, type ObjectRow } from '../metadata/metadata-rows';
import { PermissionService } from '../permissions/permission.service';
import { decryptFieldValue, encryptFieldValue } from './field-crypto';
import { encodeCursor, parseListQuery } from './record-query';
import { loadRecordFields, type RecordField } from './record-fields';
import { duplicateValueError, insertRecords } from './record-store';
import { sanitizeRichText } from './rich-text';

type Trx = Transaction<Database>;
type RecordRow = Selectable<RecordsTable>;

/** Everything one request needs about the object it works on. */
interface ObjectScope {
  trx: Trx;
  auth: AuthContext;
  object: ObjectRow;
  fields: RecordField[];
  viewEncrypted: boolean;
  locale: RecordLocale;
  timeZone: string;
  /** Related objects the caller may read (lookup names, references), by id. */
  readable: (objectId: string) => Promise<boolean>;
}

const isComputed = (f: RecordField) => FIELD_TYPES[f.type].readOnly;
const isBlank = (v: unknown) => v === null || v === undefined;

/**
 * Records of any object (CLAUDE.md §5.4). Every request runs in the
 * request's tenant transaction (RLS), so a write is all-or-nothing.
 *
 * Writes: object permission (403) → field-level security (hidden fields are
 * unknown, read-only fields refused) → validation by field type (shared
 * registry; rich text sanitised first) → default values (create) →
 * references checked → auto numbers + save (record-store) .
 * Reads: only fields the profile can see, each as { value, display }.
 *
 * Objects In Development are visible to admin profiles only (404 otherwise).
 * Formula / roll-up values, field history, roll-up recalculation and the
 * lookup delete rules come in Milestone 5.
 */
@Injectable()
export class RecordsService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly permissions: PermissionService,
  ) {}

  async list(objectApiName: string, query: Record<string, unknown>): Promise<RecordListResponse> {
    const scope = await this.scope(objectApiName, 'read', single(query.locale));
    const readableTargets = new Map<string, boolean>();
    for (const f of scope.fields) {
      if (f.relatedObjectId) readableTargets.set(f.id, await scope.readable(f.relatedObjectId));
    }
    const { limit, sort, where, after } = parseListQuery(
      query,
      scope.fields,
      (f) => readableTargets.get(f.id) === true,
    );

    let base = scope.trx
      .selectFrom('records as r')
      .where('r.object_id', '=', scope.object.id)
      .where('r.is_deleted', '=', false);
    for (const condition of where) base = base.where(condition);

    let q = base.selectAll('r').select(sql<string | null>`(${sort.expr})::text`.as('sort_value'));
    if (after) q = q.where(after);
    // One transaction = one connection: run the two queries one after the other.
    const rows = await q
      .orderBy(sort.expr, (ob) => (sort.dir === 'asc' ? ob.asc() : ob.desc()).nullsLast())
      .orderBy('r.id', sort.dir)
      .limit(limit + 1)
      .execute();
    const count = await base
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .executeTakeFirstOrThrow();

    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      records: await this.toDetails(scope, page),
      nextCursor: rows.length > limit && last ? encodeCursor(sort, last.sort_value, last.id) : null,
      totalCount: Number(count.n),
    };
  }

  async get(objectApiName: string, id: string, locale?: string): Promise<RecordDetail> {
    const scope = await this.scope(objectApiName, 'read', locale);
    const row = await this.findRow(scope, id);
    return (await this.toDetails(scope, [row]))[0]!;
  }

  /**
   * Metadata of the object for the record pages (list, form, detail): the
   * caller's object permissions and every field they can see. Same access
   * rules as the records (404 for In Development objects, 403 without read).
   */
  async describe(objectApiName: string): Promise<RecordObjectDescribe> {
    const scope = await this.scope(objectApiName, 'read', undefined);
    const { object } = scope;
    const visible = scope.fields.filter((f) => f.visible);
    const ordered = [
      ...visible
        .filter((f) => f.layoutOrder !== null)
        .sort((a, b) => a.layoutOrder! - b.layoutOrder!),
      ...visible.filter((f) => f.layoutOrder === null),
    ];

    const relatedIds = [
      ...new Set(ordered.flatMap((f) => (f.relatedObjectId ? [f.relatedObjectId] : []))),
    ];
    const relatedRows = relatedIds.length
      ? await scope.trx
          .selectFrom('object_definitions')
          .select(['id', 'api_name', 'label_ja', 'label_en'])
          .where('id', 'in', relatedIds)
          .execute()
      : [];
    const related = new Map<string, RecordRelatedObject>();
    for (const row of relatedRows) {
      related.set(row.id, {
        apiName: row.api_name,
        labelJa: row.label_ja,
        labelEn: row.label_en,
        readable: await scope.readable(row.id),
      });
    }

    const fields: RecordDescribeField[] = ordered.map((f) => {
      const relatedObject = f.relatedObjectId ? (related.get(f.relatedObjectId) ?? null) : null;
      return {
        apiName: f.apiName,
        type: f.type,
        length: f.length,
        decimalPlaces: f.decimalPlaces,
        config: f.config,
        picklistValues: f.picklistValues,
        labelJa: f.labelJa,
        labelEn: f.labelEn,
        helpText: f.helpText,
        required: this.isRequired(scope, f),
        readOnly: f.readOnly || isComputed(f) || this.nameIsAutoNumber(scope, f),
        isNameField: f.isNameField,
        isCustom: f.isCustom,
        defaultValue: f.defaultValue,
        visibleLines: f.visibleLines,
        layoutOrder: f.layoutOrder,
        sortable:
          SORTABLE_FIELD_TYPES.includes(f.type) &&
          (f.relatedObjectId === null || relatedObject?.readable === true),
        relatedObject,
      };
    });

    return {
      apiName: object.api_name,
      labelJa: object.label_ja,
      labelEn: object.label_en,
      pluralJa: object.plural_ja,
      pluralEn: object.plural_en,
      isCustom: object.is_custom,
      color: object.color,
      deploymentStatus: object.deployment_status,
      recordNameType: object.record_name_type,
      permissions: await this.permissions.objectAccess(
        { id: object.id },
        { trx: scope.trx, auth: scope.auth },
      ),
      fields,
      listColumns: pickListColumns(fields),
    };
  }

  /**
   * Tabs of the main navigation: objects with a tab the caller may read;
   * In Development objects for admin profiles only (CLAUDE.md §7).
   * Standard objects first (in creation order), then custom objects.
   */
  async tabs(): Promise<NavigationTab[]> {
    const trx = this.tenantDb.trx();
    const auth = this.tenantDb.auth();
    let query = trx
      .selectFrom('object_definitions')
      .selectAll()
      .where('has_tab', '=', true)
      .orderBy('is_custom')
      .orderBy('created_at')
      .orderBy('api_name');
    if (!auth.isAdmin) query = query.where('deployment_status', '=', 'deployed');
    const rows = await query.execute();
    const readable = await this.permissions.readableObjectIds(
      rows.map((r) => r.id),
      { trx, auth },
    );
    return rows
      .filter((r) => readable.has(r.id))
      .map((r) => ({
        apiName: r.api_name,
        labelJa: r.label_ja,
        labelEn: r.label_en,
        pluralJa: r.plural_ja,
        pluralEn: r.plural_en,
        color: r.color,
        inDevelopment: r.deployment_status === 'in_development',
      }));
  }

  async create(
    objectApiName: string,
    input: RecordWriteInput,
    locale?: string,
  ): Promise<RecordDetail> {
    const scope = await this.scope(objectApiName, 'create', locale, true);
    const errors: FieldError[] = [];
    const values = this.validateInput(scope, input.data, null, errors);

    // Defaults, then required fields (a default can satisfy `required`).
    for (const field of scope.fields) {
      if (values.has(field) || isComputed(field) || this.nameIsAutoNumber(scope, field)) continue;
      const value = defaultFieldValue(field, field.defaultValue);
      if (!isBlank(value)) values.set(field, value);
    }
    for (const field of scope.fields) {
      if (!this.isRequired(scope, field) || errors.some((e) => e.path === `data.${field.apiName}`))
        continue;
      if (isBlank(values.get(field))) {
        errors.push({ path: `data.${field.apiName}`, code: 'FIELD_REQUIRED' });
      }
    }
    await this.checkReferences(scope, values, errors);
    const ownerId = input.ownerId ?? scope.auth.userId;
    if (input.ownerId !== undefined) await this.checkOwner(scope, input.ownerId, errors);
    if (errors.length > 0) throw new AppError(400, 'VALIDATION_FAILED', {}, errors);

    let name: string | undefined;
    const data: Record<string, unknown> = {};
    for (const [field, value] of values) {
      if (isBlank(value)) continue;
      if (field.isNameField) name = value as string;
      else data[field.apiName] = this.toStored(scope, field, value);
    }
    const [saved] = await insertRecords(
      scope.trx,
      { tenantId: scope.auth.tenantId, userId: scope.auth.userId },
      scope.object.id,
      [{ name, ownerId, data }],
    );
    return (await this.toDetails(scope, [await this.findRow(scope, saved!.id)]))[0]!;
  }

  async update(
    objectApiName: string,
    id: string,
    input: RecordWriteInput,
    locale?: string,
  ): Promise<RecordDetail> {
    const scope = await this.scope(objectApiName, 'edit', locale, true);
    const row = await this.findRow(scope, id, true);
    const errors: FieldError[] = [];
    const values = this.validateInput(scope, input.data, row, errors);

    for (const [field, value] of values) {
      if (this.isRequired(scope, field) && isBlank(value)) {
        errors.push({ path: `data.${field.apiName}`, code: 'FIELD_REQUIRED' });
      }
      // Master-detail: a record changes its master only when reparenting is allowed.
      if (
        field.type === 'master_detail' &&
        field.config.allow_reparenting !== true &&
        !isBlank(row.data[field.apiName]) &&
        value !== row.data[field.apiName]
      ) {
        errors.push({ path: `data.${field.apiName}`, code: 'FIELD_READ_ONLY' });
      }
    }
    await this.checkReferences(scope, values, errors);
    if (input.ownerId !== undefined && input.ownerId !== row.owner_id) {
      await this.checkOwner(scope, input.ownerId, errors);
    }
    if (errors.length > 0) throw new AppError(400, 'VALIDATION_FAILED', {}, errors);

    let name = row.name;
    const data: Record<string, unknown> = { ...row.data };
    for (const [field, value] of values) {
      if (field.isNameField) name = value as string;
      else if (isBlank(value)) delete data[field.apiName];
      else data[field.apiName] = this.toStored(scope, field, value);
    }
    try {
      await scope.trx
        .updateTable('records')
        .set({
          name,
          data: JSON.stringify(data),
          owner_id: input.ownerId ?? row.owner_id,
          updated_by: scope.auth.userId,
          updated_at: new Date(),
        })
        .where('id', '=', row.id)
        .execute();
    } catch (error) {
      throw duplicateValueError(error, this.uniqueFields(scope)) ?? error;
    }
    return (await this.toDetails(scope, [await this.findRow(scope, row.id)]))[0]!;
  }

  /** Soft delete (is_deleted = true). Cascade / restrict rules come in Milestone 5. */
  async remove(objectApiName: string, id: string): Promise<void> {
    const scope = await this.scope(objectApiName, 'delete', undefined, true);
    const result = await scope.trx
      .updateTable('records')
      .set({ is_deleted: true, updated_by: scope.auth.userId, updated_at: new Date() })
      .where('id', '=', id)
      .where('object_id', '=', scope.object.id)
      .where('is_deleted', '=', false)
      .executeTakeFirst();
    if (Number(result.numUpdatedRows) === 0) throw new AppError(404, 'NOT_FOUND');
  }

  // --- scope --------------------------------------------------------------------------

  /**
   * The object (404 when unknown, or In Development for a non-admin), the
   * caller's permission for `action` (403), fields with FLS, and display
   * settings. Writes lock the object row FOR KEY SHARE: field changes (FOR
   * UPDATE) wait until the write ends, other record writes do not.
   */
  private async scope(
    objectApiName: string,
    action: ObjectAction,
    locale: string | undefined,
    write = false,
  ): Promise<ObjectScope> {
    const trx = this.tenantDb.trx();
    const auth = this.tenantDb.auth();
    const ctx = { trx, auth };
    const found = await findObjectOrNull(trx, objectApiName);
    if (!found || (found.deployment_status === 'in_development' && !auth.isAdmin)) {
      throw new AppError(404, 'NOT_FOUND');
    }
    await this.permissions.assert(action, { id: found.id }, ctx);
    let object = found;
    if (write) {
      const locked = await trx
        .selectFrom('object_definitions')
        .selectAll()
        .where('id', '=', found.id)
        .forKeyShare()
        .executeTakeFirst();
      if (!locked) throw new AppError(404, 'NOT_FOUND');
      object = locked;
    }

    const [access, viewEncrypted, user] = await Promise.all([
      this.permissions.fieldAccess(object.id, ctx),
      this.permissions.canViewEncryptedData(ctx),
      trx
        .selectFrom('users')
        .select(['locale', 'time_zone'])
        .where('id', '=', auth.userId)
        .executeTakeFirst(),
    ]);
    const fields = await loadRecordFields(trx, object.id, access);

    const readableCache = new Map<string, Promise<boolean>>();
    const readable = (objectId: string) => {
      let result = readableCache.get(objectId);
      if (!result) {
        result = (async () => {
          const target = await trx
            .selectFrom('object_definitions')
            .select('deployment_status')
            .where('id', '=', objectId)
            .executeTakeFirst();
          if (!target) return false;
          if (target.deployment_status === 'in_development' && !auth.isAdmin) return false;
          return this.permissions.can('read', { id: objectId }, ctx);
        })();
        readableCache.set(objectId, result);
      }
      return result;
    };

    return {
      trx,
      auth,
      object,
      fields,
      viewEncrypted,
      locale: locale === 'ja' || locale === 'en' ? locale : (user?.locale ?? 'ja'),
      timeZone: user?.time_zone ?? 'Asia/Tokyo',
      readable,
    };
  }

  private async findRow(scope: ObjectScope, id: string, lock = false): Promise<RecordRow> {
    let query = scope.trx
      .selectFrom('records')
      .selectAll()
      .where('id', '=', id)
      .where('object_id', '=', scope.object.id)
      .where('is_deleted', '=', false);
    if (lock) query = query.forUpdate();
    const row = await query.executeTakeFirst();
    if (!row) throw new AppError(404, 'NOT_FOUND');
    return row;
  }

  // --- writes ---------------------------------------------------------------------------

  private nameIsAutoNumber(scope: ObjectScope, field: RecordField): boolean {
    return field.isNameField && scope.object.record_name_type === 'auto_number';
  }

  private isRequired(scope: ObjectScope, field: RecordField): boolean {
    if (isComputed(field) || this.nameIsAutoNumber(scope, field)) return false;
    return field.required || field.isNameField || FIELD_TYPES[field.type].alwaysRequired;
  }

  /**
   * Checks every key of the request's `data` and returns the values to store
   * (null = clear). `row` is the stored record on update.
   */
  private validateInput(
    scope: ObjectScope,
    data: Record<string, unknown>,
    row: RecordRow | null,
    errors: FieldError[],
  ): Map<RecordField, unknown> {
    const values = new Map<RecordField, unknown>();
    for (const [key, raw] of Object.entries(data)) {
      const path = `data.${key}`;
      const field = scope.fields.find((f) => f.apiName.toLowerCase() === key.toLowerCase());
      // Hidden fields are treated as unknown: their existence is not revealed.
      if (!field || !field.visible) {
        errors.push({ path, code: 'FIELD_UNKNOWN' });
        continue;
      }
      if (values.has(field)) {
        errors.push({ path, code: 'FIELD_DUPLICATE' });
        continue;
      }
      if (field.readOnly || isComputed(field) || this.nameIsAutoNumber(scope, field)) {
        errors.push({ path, code: 'FIELD_READ_ONLY' });
        continue;
      }
      let existing: unknown = row
        ? field.isNameField
          ? row.name
          : row.data[field.apiName]
        : undefined;
      if (field.type === 'encrypted_text' && row) existing = this.decrypt(scope, field, existing);
      const input =
        field.type === 'rich_text_area' && typeof raw === 'string' ? sanitizeRichText(raw) : raw;
      const result = validateFieldValue(field, input, { existing });
      if (!result.ok) {
        errors.push({ path, code: result.issue.code, params: result.issue.params });
        continue;
      }
      values.set(field, result.value);
    }
    return values;
  }

  /** Lookup / master-detail values: a live record of the related object the caller can read. */
  private async checkReferences(
    scope: ObjectScope,
    values: Map<RecordField, unknown>,
    errors: FieldError[],
  ): Promise<void> {
    const refs = [...values].filter(
      (e): e is [RecordField, string] => e[0].relatedObjectId !== null && typeof e[1] === 'string',
    );
    if (refs.length === 0) return;
    const ids = [...new Set(refs.map(([, id]) => id))];
    const found = await scope.trx
      .selectFrom('records')
      .select(['id', 'object_id'])
      .where('id', 'in', ids)
      .where('is_deleted', '=', false)
      .execute();
    for (const [field, id] of refs) {
      const ok =
        found.some((r) => r.id === id && r.object_id === field.relatedObjectId) &&
        (await scope.readable(field.relatedObjectId!));
      if (!ok) errors.push({ path: `data.${field.apiName}`, code: 'FIELD_INVALID_REFERENCE' });
    }
  }

  private async checkOwner(scope: ObjectScope, ownerId: string, errors: FieldError[]) {
    const user = await scope.trx
      .selectFrom('users')
      .select('id')
      .where('id', '=', ownerId)
      .where('status', '=', 'active')
      .executeTakeFirst();
    if (!user) errors.push({ path: 'ownerId', code: 'FIELD_INVALID_REFERENCE' });
  }

  private toStored(scope: ObjectScope, field: RecordField, value: unknown): unknown {
    if (field.type !== 'encrypted_text') return value;
    return encryptFieldValue(value as string, { tenantId: scope.auth.tenantId, fieldId: field.id });
  }

  private decrypt(scope: ObjectScope, field: RecordField, stored: unknown): string | null {
    return decryptFieldValue(stored, { tenantId: scope.auth.tenantId, fieldId: field.id });
  }

  private uniqueFields(scope: ObjectScope) {
    return scope.fields
      .filter((f) => f.indexed)
      .map((f) => ({ id: f.id, api_name: f.apiName, label_ja: f.labelJa, label_en: f.labelEn }));
  }

  // --- reads ----------------------------------------------------------------------------

  private async toDetails(scope: ObjectScope, rows: RecordRow[]): Promise<RecordDetail[]> {
    if (rows.length === 0) return [];
    const visible = scope.fields.filter((f) => f.visible);

    // Names of related records (only of objects the caller can read).
    const lookupIds = new Set<string>();
    for (const f of visible) {
      if (!f.relatedObjectId || !(await scope.readable(f.relatedObjectId))) continue;
      for (const row of rows) {
        const v = row.data[f.apiName];
        if (typeof v === 'string') lookupIds.add(v);
      }
    }
    const related = lookupIds.size
      ? await scope.trx
          .selectFrom('records')
          .select(['id', 'object_id', 'name'])
          .where('id', 'in', [...lookupIds])
          .where('is_deleted', '=', false)
          .execute()
      : [];
    const readableTargets = new Set<string>();
    for (const f of visible) {
      if (f.relatedObjectId && (await scope.readable(f.relatedObjectId))) {
        readableTargets.add(f.relatedObjectId);
      }
    }

    const userIds = new Set(rows.flatMap((r) => [r.owner_id, r.created_by, r.updated_by]));
    const users = await scope.trx
      .selectFrom('users')
      .select(['id', 'last_name', 'first_name'])
      .where('id', 'in', [...userIds])
      .execute();
    const userRef = (id: string) => {
      const u = users.find((x) => x.id === id);
      return {
        id,
        name: u
          ? formatUserName({ lastName: u.last_name, firstName: u.first_name }, scope.locale)
          : '',
      };
    };

    const display = { locale: scope.locale, timeZone: scope.timeZone };
    return rows.map((row) => {
      const fields: Record<string, RecordFieldValue> = {};
      for (const f of visible) {
        const stored = f.isNameField ? row.name : (row.data[f.apiName] ?? null);
        if (f.type === 'formula' || f.type === 'roll_up_summary') {
          fields[f.apiName] = { value: null, display: null }; // Milestone 5
        } else if (f.type === 'encrypted_text') {
          const plain = this.decrypt(scope, f, stored);
          const shown =
            plain === null
              ? null
              : scope.viewEncrypted
                ? plain
                : maskEncryptedValue(plain, f.config);
          fields[f.apiName] = { value: shown, display: shown };
        } else if (f.relatedObjectId) {
          const target = related.find((r) => r.id === stored && r.object_id === f.relatedObjectId);
          fields[f.apiName] = {
            value: stored,
            display: target && readableTargets.has(f.relatedObjectId) ? target.name : null,
          };
        } else {
          fields[f.apiName] = { value: stored, display: formatFieldValue(f, stored, display) };
        }
      }
      return {
        id: row.id,
        objectApiName: scope.object.api_name,
        name: row.name,
        owner: userRef(row.owner_id),
        createdBy: userRef(row.created_by),
        createdAt: row.created_at.toISOString(),
        updatedBy: userRef(row.updated_by),
        updatedAt: row.updated_at.toISOString(),
        fields,
      };
    });
  }
}

function single(value: unknown): string | undefined {
  if (Array.isArray(value)) return typeof value[0] === 'string' ? value[0] : undefined;
  return typeof value === 'string' ? value : undefined;
}
