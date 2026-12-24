import { Injectable } from '@nestjs/common';
import {
  canTrackHistory,
  type ChildRelationship,
  CUSTOM_SUFFIX,
  type CreateObjectInput,
  type ObjectDetail,
  type ObjectReference,
  type ObjectSettingKey,
  type ObjectSettings,
  type ObjectSummary,
  OBJECT_SETTING_KEYS,
  objectSettingIssues,
  parseFieldConfig,
  type RecordNameType,
  STANDARD_OBJECT_EDITABLE_SETTINGS,
  splitFieldSettings,
  type UpdateObjectInput,
} from '@novacrm/shared';
import { sql, type Transaction } from 'kysely';
import { AppError, type FieldError } from '../../common/app-error';
import type { Database } from '../../database/database';
import { TenantDbService } from '../../database/tenant-db.service';
import { StorageService } from '../../storage/storage.service';
import { PermissionService } from '../permissions/permission.service';
import { crossObjectFormulas } from './formula-metadata';
import {
  ensureDefaultLayout,
  grantDefaultFieldPermissions,
  grantDefaultObjectPermissions,
  provisionSystemFields,
} from '../tenants/provision-tenant';
import {
  defaultLayoutSummary,
  findObject,
  findObjectOrNull,
  isUniqueViolation,
  type ObjectRow,
  picklistValuesByField,
  toFieldSummary,
} from './metadata-rows';

const API_NAME_INDEXES = new Set([
  'object_definitions_api_name_ci',
  'object_definitions_tenant_id_api_name_key',
]);

/** api_name of every object's record-name field (maps to records.name). */
const NAME_FIELD_API_NAME = 'Name';
const TEXT_NAME_LENGTH = 255;

/** Settings stored 1:1 in an object_definitions column (autoNumberStart is special). */
const SETTING_COLUMNS = {
  labelJa: 'label_ja',
  labelEn: 'label_en',
  pluralJa: 'plural_ja',
  pluralEn: 'plural_en',
  description: 'description',
  helpType: 'help_type',
  helpUrl: 'help_url',
  recordNameLabelJa: 'record_name_label_ja',
  recordNameLabelEn: 'record_name_label_en',
  recordNameType: 'record_name_type',
  autoNumberFormat: 'auto_number_format',
  allowReports: 'allow_reports',
  allowActivities: 'allow_activities',
  trackFieldHistory: 'track_field_history',
  allowChatter: 'allow_chatter',
  allowSharing: 'allow_sharing',
  allowBulkApi: 'allow_bulk_api',
  allowStreamingApi: 'allow_streaming_api',
  deploymentStatus: 'deployment_status',
  allowSearch: 'allow_search',
  notesAndAttachments: 'notes_and_attachments',
  hasTab: 'has_tab',
  color: 'color',
} as const satisfies Record<Exclude<ObjectSettingKey, 'autoNumberStart'>, keyof ObjectRow>;

/**
 * Setup > Object Manager: list, read, create, change and delete objects.
 * Admin-only (AdminGuard on the controller + PermissionService here).
 * Every method runs in the request's single tenant transaction, so a failed
 * step rolls back the whole change.
 */
@Injectable()
export class ObjectsService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly permissions: PermissionService,
    private readonly storage: StorageService,
  ) {}

  async list(): Promise<ObjectSummary[]> {
    this.permissions.assertCanCustomize();
    const rows = await this.tenantDb
      .trx()
      .selectFrom('object_definitions')
      .selectAll('object_definitions')
      .select((eb) =>
        eb
          .selectFrom('field_definitions')
          .select((c) => c.fn.countAll<string>().as('n'))
          .whereRef('field_definitions.object_id', '=', 'object_definitions.id')
          .as('field_count'),
      )
      .orderBy('is_custom')
      .orderBy('label_en')
      .orderBy('api_name')
      .execute();
    return rows.map((row) => toSummary(row, Number(row.field_count ?? 0)));
  }

  async get(apiName: string): Promise<ObjectDetail> {
    this.permissions.assertCanCustomize();
    const trx = this.tenantDb.trx();
    return this.detail(trx, await this.findRow(trx, apiName));
  }

  /**
   * Creates a custom object with everything it needs at once: the record-name
   * field (Text or Auto Number), the system fields (OwnerId, CreatedById, …),
   * a default page layout with the name and the owner, and
   * the default object and field permissions of every profile.
   */
  async create(input: CreateObjectInput): Promise<ObjectDetail> {
    this.permissions.assertCanCustomize();
    const trx = this.tenantDb.trx();
    const { tenantId } = this.tenantDb.auth();

    // Friendly check first; the unique index catches concurrent requests.
    const existing = await this.findRowOrNull(trx, input.apiName);
    if (existing) throw apiNameTaken();

    const isAutoNumber = input.recordNameType === 'auto_number';
    const object = await withApiNameCheck(() =>
      trx
        .insertInto('object_definitions')
        .values({
          tenant_id: tenantId,
          api_name: input.apiName,
          is_custom: true,
          ...settingColumns(input),
          auto_number_format: isAutoNumber ? input.autoNumberFormat : null,
          auto_number_next: String(isAutoNumber ? input.autoNumberStart : 1),
        })
        .returningAll()
        .executeTakeFirstOrThrow(),
    );

    const nameField = nameFieldDefinition(input.recordNameType, {
      format: input.autoNumberFormat,
      start: input.autoNumberStart,
    });
    const field = await trx
      .insertInto('field_definitions')
      .values({
        tenant_id: tenantId,
        object_id: object.id,
        api_name: NAME_FIELD_API_NAME,
        label_ja: input.recordNameLabelJa,
        label_en: input.recordNameLabelEn,
        type: nameField.type,
        is_custom: false,
        is_name_field: true,
        required: true,
        ...nameField.columns,
        config: JSON.stringify(nameField.config),
        sort_order: 10,
        in_layout: true,
      })
      .returning('id')
      .executeTakeFirstOrThrow();

    const systemFieldIds = await provisionSystemFields(trx, tenantId, object.id);

    const base = input.apiName.slice(0, -CUSTOM_SUFFIX.length);
    await ensureDefaultLayout(trx, tenantId, object.id, {
      api_name: `${base}_Layout`,
      label_ja: `${input.labelJa}レイアウト`,
      label_en: `${input.labelEn} Layout`,
    });
    await grantDefaultObjectPermissions(trx, tenantId, [object.id]);
    await grantDefaultFieldPermissions(trx, tenantId, [field.id, ...systemFieldIds]);

    return this.detail(trx, object);
  }

  /**
   * Changes the settings sent. The api_name never changes. On a standard
   * object only the labels, description and help can change (400 with the
   * refused settings in details.settings).
   */
  async update(apiName: string, input: UpdateObjectInput): Promise<ObjectDetail> {
    this.permissions.assertCanCustomize();
    const trx = this.tenantDb.trx();
    const { tenantId } = this.tenantDb.auth();
    const current = await this.findRow(trx, apiName, { lock: true });

    const apiNameChanged =
      input.apiName !== undefined &&
      !(
        typeof input.apiName === 'string' &&
        input.apiName.trim().toLowerCase() === current.api_name.toLowerCase()
      );
    const sent = OBJECT_SETTING_KEYS.filter((k) => input[k] !== undefined);

    if (!current.is_custom) {
      const refused: string[] = [
        ...(apiNameChanged ? ['apiName'] : []),
        ...sent.filter((k) => !STANDARD_OBJECT_EDITABLE_SETTINGS.includes(k)),
      ];
      if (refused.length > 0) {
        throw new AppError(
          400,
          'OBJECT_STANDARD_SETTING_NOT_EDITABLE',
          {},
          refused.map((path) => ({ path, code: 'FIELD_NOT_EDITABLE' as const })),
          { settings: refused },
        );
      }
    } else if (apiNameChanged) {
      throw new AppError(400, 'VALIDATION_FAILED', {}, [
        { path: 'apiName', code: 'FIELD_NOT_EDITABLE' },
      ]);
    }

    const before = toSettings(current);
    const merged = { ...before, ...definedSettings(input) };
    const issues: FieldError[] = objectSettingIssues(merged).map((i) => ({
      path: i.path,
      code: i.code,
    }));
    if (issues.length > 0) throw new AppError(400, 'VALIDATION_FAILED', {}, issues);

    const isAutoNumber = merged.recordNameType === 'auto_number';
    const typeChanged = merged.recordNameType !== before.recordNameType;
    const formatChanged = merged.autoNumberFormat !== before.autoNumberFormat;
    const startSent = input.autoNumberStart !== undefined;

    const changes: Record<string, unknown> = {};
    for (const key of sent) {
      if (key !== 'autoNumberStart') changes[SETTING_COLUMNS[key]] = merged[key];
    }
    if (!isAutoNumber) changes.auto_number_format = null;
    if (isAutoNumber && (typeChanged || startSent)) {
      changes.auto_number_next = String(input.autoNumberStart ?? 1);
    }
    if (Object.keys(changes).length > 0) {
      await trx
        .updateTable('object_definitions')
        .set(changes)
        .where('id', '=', current.id)
        .execute();
    }

    if (current.is_custom) {
      await this.updateNameField(trx, tenantId, current.id, {
        labelJa: input.recordNameLabelJa,
        labelEn: input.recordNameLabelEn,
        type: merged.recordNameType,
        typeChanged,
        configChanged: typeChanged || (isAutoNumber && (formatChanged || startSent)),
        format: merged.autoNumberFormat,
        start: input.autoNumberStart ?? Number(current.auto_number_next),
      });
    }

    return this.detail(trx, await this.findRow(trx, current.api_name));
  }

  /**
   * Deletes a custom object with its fields, layouts and permissions
   * (cascade). Refused (409) for standard objects and while lookup /
   * master-detail (or roll-up summary) fields on other objects point at it,
   * or formulas of other objects read its records (`Company__r.Name`).
   *
   * The object row is locked FOR UPDATE: code that adds a field pointing at
   * an object must lock that object row (FOR SHARE) too, so a new reference
   * cannot slip in between the check and the delete.
   */
  async remove(apiName: string): Promise<void> {
    this.permissions.assertCanCustomize();
    const trx = this.tenantDb.trx();
    const current = await this.findRow(trx, apiName, { lock: true });
    if (!current.is_custom) throw new AppError(409, 'OBJECT_STANDARD_PROTECTED');

    const referencedBy = await this.references(trx, current.id);
    if (referencedBy.length > 0) {
      throw new AppError(409, 'OBJECT_IN_USE', {}, [], { referencedBy });
    }
    // The records' attachments go with them; their files after the commit.
    const files = await trx
      .selectFrom('attachments as a')
      .innerJoin('records as r', (join) =>
        join.onRef('r.tenant_id', '=', 'a.tenant_id').onRef('r.id', '=', 'a.record_id'),
      )
      .select('a.storage_key')
      .where('r.object_id', '=', current.id)
      .execute();
    await trx.deleteFrom('object_definitions').where('id', '=', current.id).execute();
    for (const file of files) {
      this.tenantDb.afterCommit(() => this.storage.delete(file.storage_key));
    }
  }

  // --- helpers ------------------------------------------------------------------------

  /** The object by api_name, ignoring case; 404 when missing (or another tenant's). */
  private findRow(
    trx: Transaction<Database>,
    apiName: string,
    opts: { lock?: boolean } = {},
  ): Promise<ObjectRow> {
    return findObject(trx, apiName, opts.lock ? 'update' : undefined);
  }

  private findRowOrNull(
    trx: Transaction<Database>,
    apiName: string,
  ): Promise<ObjectRow | undefined> {
    return findObjectOrNull(trx, apiName);
  }

  /** Fields of OTHER objects that point at the object (lookup, master-detail, roll-up). */
  private async references(
    trx: Transaction<Database>,
    objectId: string,
  ): Promise<ObjectReference[]> {
    const rows = await trx
      .selectFrom('field_definitions as f')
      .innerJoin('object_definitions as o', (join) =>
        join.onRef('o.tenant_id', '=', 'f.tenant_id').onRef('o.id', '=', 'f.object_id'),
      )
      .select([
        'o.api_name as object_api_name',
        'o.label_ja as object_label_ja',
        'o.label_en as object_label_en',
        'f.api_name as field_api_name',
        'f.label_ja as field_label_ja',
        'f.label_en as field_label_en',
        'f.type',
      ])
      .where('f.object_id', '<>', objectId)
      .where((eb) =>
        eb.or([
          eb.and([
            eb('f.type', 'in', ['lookup', 'master_detail']),
            eb(sql<string>`f.config ->> 'related_object_id'`, '=', objectId),
          ]),
          eb.and([
            eb('f.type', '=', 'roll_up_summary'),
            eb(sql<string>`f.config ->> 'summarized_object_id'`, '=', objectId),
          ]),
        ]),
      )
      .orderBy('o.api_name')
      .orderBy('f.api_name')
      .execute();
    const out: ObjectReference[] = rows.map((r) => ({
      objectApiName: r.object_api_name,
      objectLabelJa: r.object_label_ja,
      objectLabelEn: r.object_label_en,
      fieldApiName: r.field_api_name,
      fieldLabelJa: r.field_label_ja,
      fieldLabelEn: r.field_label_en,
      type: r.type as ObjectReference['type'],
    }));
    // Formulas of other objects that read this object's records (Company__r.Name).
    for (const cross of await crossObjectFormulas(trx)) {
      if (cross.object.id === objectId || !cross.objectIds.has(objectId)) continue;
      out.push({
        objectApiName: cross.object.api_name,
        objectLabelJa: cross.object.label_ja,
        objectLabelEn: cross.object.label_en,
        fieldApiName: cross.field.api_name,
        fieldLabelJa: cross.field.label_ja,
        fieldLabelEn: cross.field.label_en,
        type: 'formula',
      });
    }
    return out;
  }

  /**
   * Keeps the record-name field in step with the object's record name
   * settings. When its type changes (Text <-> Auto Number), its field-level
   * security is reset to the defaults (Auto Number is read-only for everyone).
   */
  private async updateNameField(
    trx: Transaction<Database>,
    tenantId: string,
    objectId: string,
    change: {
      labelJa: string | undefined;
      labelEn: string | undefined;
      type: RecordNameType;
      typeChanged: boolean;
      configChanged: boolean;
      format: string | null;
      start: number;
    },
  ): Promise<void> {
    const set: Record<string, unknown> = {};
    if (change.labelJa !== undefined) set.label_ja = change.labelJa;
    if (change.labelEn !== undefined) set.label_en = change.labelEn;
    if (change.configChanged) {
      const def = nameFieldDefinition(change.type, { format: change.format, start: change.start });
      Object.assign(set, def.columns, { type: def.type, config: JSON.stringify(def.config) });
      // An auto number cannot be tracked (its earlier history stays).
      if (!canTrackHistory(def.type)) set.track_history = false;
    }
    if (Object.keys(set).length === 0) return;

    const field = await trx
      .updateTable('field_definitions')
      .set(set)
      .where('object_id', '=', objectId)
      .where('is_name_field', '=', true)
      .returning('id')
      .executeTakeFirstOrThrow();
    if (change.typeChanged) {
      await trx.deleteFrom('field_permissions').where('field_id', '=', field.id).execute();
      await grantDefaultFieldPermissions(trx, tenantId, [field.id]);
    }
  }

  private async detail(trx: Transaction<Database>, object: ObjectRow): Promise<ObjectDetail> {
    const fields = await trx
      .selectFrom('field_definitions')
      .selectAll()
      .where('object_id', '=', object.id)
      .orderBy('sort_order')
      .orderBy('api_name')
      .execute();
    const valuesByField = await picklistValuesByField(
      trx,
      fields.map((f) => f.id),
    );
    return {
      id: object.id,
      apiName: object.api_name,
      isCustom: object.is_custom,
      ...toSettings(object),
      autoNumberNext: Number(object.auto_number_next),
      createdAt: object.created_at.toISOString(),
      updatedAt: object.updated_at.toISOString(),
      fields: fields.map((f) => toFieldSummary(f, valuesByField.get(f.id) ?? [])),
      layout: await defaultLayoutSummary(trx, object.id),
      childRelationships: await this.childRelationships(trx, object.id),
    };
  }

  /** Lookup and master-detail fields (self lookups included) whose related object is this one. */
  private async childRelationships(
    trx: Transaction<Database>,
    objectId: string,
  ): Promise<ChildRelationship[]> {
    const rows = await trx
      .selectFrom('field_definitions as f')
      .innerJoin('object_definitions as o', (join) =>
        join.onRef('o.tenant_id', '=', 'f.tenant_id').onRef('o.id', '=', 'f.object_id'),
      )
      .select([
        'o.id as object_id',
        'o.api_name as object_api_name',
        'o.label_ja as object_label_ja',
        'o.label_en as object_label_en',
        'f.api_name as field_api_name',
        'f.label_ja as field_label_ja',
        'f.label_en as field_label_en',
        'f.id as field_id',
        'f.type',
      ])
      .where('f.type', 'in', ['lookup', 'master_detail'])
      .where(sql<string>`f.config ->> 'related_object_id'`, '=', objectId)
      .orderBy('o.api_name')
      .orderBy('f.api_name')
      .execute();
    return rows.map((r) => ({
      objectId: r.object_id,
      objectApiName: r.object_api_name,
      objectLabelJa: r.object_label_ja,
      objectLabelEn: r.object_label_en,
      fieldId: r.field_id,
      fieldApiName: r.field_api_name,
      fieldLabelJa: r.field_label_ja,
      fieldLabelEn: r.field_label_en,
      type: r.type as ChildRelationship['type'],
    }));
  }
}

// --- mapping ------------------------------------------------------------------------------

/** Settings of the object row (autoNumberStart is write-only; see autoNumberNext). */
function toSettings(row: ObjectRow): Omit<ObjectSettings, 'autoNumberNext'> {
  return {
    labelJa: row.label_ja,
    labelEn: row.label_en,
    pluralJa: row.plural_ja,
    pluralEn: row.plural_en,
    description: row.description,
    helpType: row.help_type,
    helpUrl: row.help_url,
    recordNameLabelJa: row.record_name_label_ja,
    recordNameLabelEn: row.record_name_label_en,
    recordNameType: row.record_name_type,
    autoNumberFormat: row.auto_number_format,
    allowReports: row.allow_reports,
    allowActivities: row.allow_activities,
    trackFieldHistory: row.track_field_history,
    allowChatter: row.allow_chatter,
    allowSharing: row.allow_sharing,
    allowBulkApi: row.allow_bulk_api,
    allowStreamingApi: row.allow_streaming_api,
    deploymentStatus: row.deployment_status,
    allowSearch: row.allow_search,
    notesAndAttachments: row.notes_and_attachments,
    hasTab: row.has_tab,
    color: row.color,
  };
}

function toSummary(row: ObjectRow, fieldCount: number): ObjectSummary {
  return {
    id: row.id,
    apiName: row.api_name,
    isCustom: row.is_custom,
    labelJa: row.label_ja,
    labelEn: row.label_en,
    pluralJa: row.plural_ja,
    pluralEn: row.plural_en,
    description: row.description,
    deploymentStatus: row.deployment_status,
    hasTab: row.has_tab,
    color: row.color,
    fieldCount,
    updatedAt: row.updated_at.toISOString(),
  };
}

/** The settings present in a PATCH body (undefined = not sent). */
function definedSettings(
  input: UpdateObjectInput,
): Partial<Omit<ObjectSettings, 'autoNumberNext'>> {
  const out: Record<string, unknown> = {};
  for (const key of OBJECT_SETTING_KEYS) {
    if (key !== 'autoNumberStart' && input[key] !== undefined) out[key] = input[key];
  }
  return out as Partial<Omit<ObjectSettings, 'autoNumberNext'>>;
}

/** object_definitions columns of a new object's settings. */
function settingColumns(input: CreateObjectInput) {
  return {
    label_ja: input.labelJa,
    label_en: input.labelEn,
    plural_ja: input.pluralJa,
    plural_en: input.pluralEn,
    description: input.description,
    help_type: input.helpType,
    help_url: input.helpUrl,
    record_name_label_ja: input.recordNameLabelJa,
    record_name_label_en: input.recordNameLabelEn,
    record_name_type: input.recordNameType,
    allow_reports: input.allowReports,
    allow_activities: input.allowActivities,
    track_field_history: input.trackFieldHistory,
    allow_chatter: input.allowChatter,
    allow_sharing: input.allowSharing,
    allow_bulk_api: input.allowBulkApi,
    allow_streaming_api: input.allowStreamingApi,
    deployment_status: input.deploymentStatus,
    allow_search: input.allowSearch,
    notes_and_attachments: input.notesAndAttachments,
    has_tab: input.hasTab,
    color: input.color,
  };
}

/** Type, columns and config of the record-name field, validated by the shared registry. */
function nameFieldDefinition(
  type: RecordNameType,
  autoNumber: { format: string | null; start: number },
) {
  const settings =
    type === 'auto_number'
      ? parseFieldConfig('auto_number', {
          display_format: autoNumber.format,
          starting_number: autoNumber.start,
        })
      : parseFieldConfig('text', { length: TEXT_NAME_LENGTH });
  return { type, ...splitFieldSettings(settings as Record<string, unknown>) };
}

function apiNameTaken(): AppError {
  return new AppError(409, 'OBJECT_API_NAME_TAKEN', {}, [
    { path: 'apiName', code: 'OBJECT_API_NAME_TAKEN' },
  ]);
}

/** Runs a write and turns a duplicate api_name (any case) into 409 OBJECT_API_NAME_TAKEN. */
async function withApiNameCheck<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (isUniqueViolation(error, API_NAME_INDEXES)) throw apiNameTaken();
    throw error;
  }
}
