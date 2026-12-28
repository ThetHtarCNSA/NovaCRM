import { Injectable } from '@nestjs/common';
import {
  canTrackHistory,
  type CreateFieldInput,
  extractFieldReferences,
  FIELD_TYPES,
  type FieldDetail,
  type FieldListViewUsage,
  type FieldPermissionInput,
  type FieldReference,
  type FieldTypeKey,
  fieldOptionIssues,
  formatUserName,
  type FormulaReturnType,
  HISTORY_LIMITS,
  isComputedField,
  joinFieldSettings,
  lookupOnDeleteIssues,
  MASTER_DETAIL_LIMITS,
  NUMERIC_FIELD_TYPES,
  type PageLayoutSummary,
  PICKLIST_FIELD_TYPES,
  type PicklistValueInput,
  safeParseFieldConfig,
  splitFieldSettings,
  STANDARD_FIELD_EDITABLE_KEYS,
  type SystemColumn,
  type UpdateFieldInput,
  type UpdateLayoutInput,
} from '@novacrm/shared';
import { sql, type Transaction } from 'kysely';
import { AppError, type FieldError } from '../../common/app-error';
import { toFieldErrors } from '../../common/zod-validation.pipe';
import type { Database } from '../../database/database';
import { TenantDbService } from '../../database/tenant-db.service';
import { PermissionService } from '../permissions/permission.service';
import { RollUpRecalcService } from '../rollups/rollup-recalc.service';
import { generateForExistingRecords } from '../records/auto-number';
import { longestEncryptedValue } from '../records/field-crypto';
import { syncOwnersOfObject } from '../records/record-owner';
import {
  longestStoredValue,
  RECORD_UNIQUE_INDEX_PREFIX,
  removeFieldValues,
} from '../records/record-store';
import { ensureDefaultLayout, grantDefaultFieldPermissions } from '../tenants/provision-tenant';
import { checkObjectFormula, crossObjectFormulas, formulaFieldError } from './formula-metadata';
import {
  defaultLayoutSummary,
  type FieldRow,
  findField,
  findFieldOrNull,
  findObject,
  findObjectById,
  isUniqueViolation,
  type ObjectRow,
  picklistValuesByField,
  toFieldSummary,
} from './metadata-rows';

const API_NAME_INDEXES = new Set([
  'field_definitions_api_name_ci',
  'field_definitions_tenant_id_object_id_api_name_key',
]);

/** Salesforce: at most 2 master-detail relationships per object. */
const MAX_MASTER_DETAIL_PER_OBJECT = MASTER_DETAIL_LIMITS.perObject;
/** Salesforce: master → detail → subdetail (3 objects in one chain). */
const MAX_MASTER_DETAIL_LEVELS = MASTER_DETAIL_LIMITS.levels;

/** Settings that never change after creation (the relationship's target). */
const IMMUTABLE_SETTINGS = [
  'related_object_id',
  'summarized_object_id',
  'relationship_field_id',
] as const;

/** Roll-up settings whose change needs every master recalculated. */
const ROLL_UP_CALCULATION_SETTINGS = ['function', 'field_to_aggregate'] as const;

/**
 * Types whose `length` is a number of characters. Shrinking it below a
 * stored value is refused (encrypted text: the decrypted values count).
 */
const CHARACTER_LENGTH_TYPES: readonly FieldTypeKey[] = [
  'text',
  'long_text_area',
  'rich_text_area',
  'encrypted_text',
];

type Trx = Transaction<Database>;

/** 400 VALIDATION_FAILED with the given field errors. */
function invalid(errors: FieldError[], details: Record<string, unknown> = {}): AppError {
  return new AppError(400, 'VALIDATION_FAILED', {}, errors, details);
}

/**
 * 409 FIELD_DUPLICATE_VALUES when making a field Unique / External ID failed
 * because records already hold duplicate values (raised by the trigger of
 * migration 0008 with the duplicated values as JSON detail); null otherwise.
 */
function duplicateValuesError(error: unknown): AppError | null {
  const e = error as { code?: unknown; constraint?: unknown; detail?: unknown } | null;
  if (
    e?.code !== '23505' ||
    typeof e.constraint !== 'string' ||
    !e.constraint.startsWith(RECORD_UNIQUE_INDEX_PREFIX)
  ) {
    return null;
  }
  let values: unknown;
  try {
    values = typeof e.detail === 'string' ? JSON.parse(e.detail) : [];
  } catch {
    values = [];
  }
  return new AppError(
    409,
    'FIELD_DUPLICATE_VALUES',
    {},
    [{ path: 'settings.unique', code: 'FIELD_DUPLICATE' }],
    { values },
  );
}

/**
 * Setup > Object Manager > Fields & Relationships and Page Layout:
 * read, create, change and delete fields, and arrange the default layout.
 * Admin-only (AdminGuard on the controller + PermissionService here).
 * Every method runs in the request's single tenant transaction, so a failed
 * step rolls back the whole change.
 *
 * Locking: the field's object row is locked FOR UPDATE (serializes field
 * changes per object: api_name checks, the master-detail limit, formula
 * references); objects a new field points at are locked FOR SHARE, so they
 * cannot be deleted (or lose the field a roll-up needs) meanwhile.
 */
@Injectable()
export class FieldsService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly permissions: PermissionService,
    private readonly rollUps: RollUpRecalcService,
  ) {}

  async get(objectApiName: string, fieldApiName: string): Promise<FieldDetail> {
    this.permissions.assertCanCustomize();
    const trx = this.tenantDb.trx();
    const object = await findObject(trx, objectApiName);
    return this.detail(trx, object, await findField(trx, object.id, fieldApiName));
  }

  /** Creates a custom field with its picklist values, field-level security and layout item. */
  async create(objectApiName: string, input: CreateFieldInput): Promise<FieldDetail> {
    this.permissions.assertCanCustomize();
    const trx = this.tenantDb.trx();
    const { tenantId } = this.tenantDb.auth();
    const object = await findObject(trx, objectApiName, 'update');

    if (FIELD_TYPES[input.type].disabled) {
      throw new AppError(400, 'FIELD_TYPE_DISABLED', {}, [
        { path: 'type', code: 'FIELD_TYPE_DISABLED' },
      ]);
    }
    if (await findFieldOrNull(trx, object.id, input.apiName)) throw apiNameTaken();
    if (input.required && !input.addToLayout) {
      throw invalid([{ path: 'addToLayout', code: 'FIELD_REQUIRED_IN_LAYOUT' }]);
    }

    const settings = await this.checkTypeRules(trx, object, {
      id: null,
      apiName: input.apiName,
      type: input.type,
      settings: input.settings,
    });
    const { columns, config } = splitFieldSettings(settings);

    if (input.trackHistory) await this.checkHistoryTracking(trx, object.id, input.type);

    const last = await trx
      .selectFrom('field_definitions')
      .select((eb) => eb.fn.max('sort_order').as('max'))
      .where('object_id', '=', object.id)
      // System fields stay last (SYSTEM_FIELD_SORT_ORDER).
      .where('system_column', 'is', null)
      .executeTakeFirst();

    let field: FieldRow;
    try {
      field = await trx
        .insertInto('field_definitions')
        .values({
          tenant_id: tenantId,
          object_id: object.id,
          api_name: input.apiName,
          label_ja: input.labelJa,
          label_en: input.labelEn,
          type: input.type,
          is_custom: true,
          required: input.required,
          ...columns,
          default_value: input.defaultValue,
          description: input.description,
          help_text: input.helpText,
          track_history: input.trackHistory,
          sort_order: (last?.max ?? 0) + 10,
          in_layout: input.addToLayout,
          config: JSON.stringify(config),
          auto_number_next:
            input.type === 'auto_number' ? String(settings.starting_number ?? 1) : null,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
    } catch (error) {
      if (isUniqueViolation(error, API_NAME_INDEXES)) throw apiNameTaken();
      throw duplicateValuesError(error) ?? error;
    }

    if (field.type === 'auto_number' && settings.generate_for_existing === true) {
      await generateForExistingRecords(trx, {
        id: field.id,
        objectId: object.id,
        apiName: field.api_name,
      });
    }

    if (PICKLIST_FIELD_TYPES.includes(field.type)) {
      await syncPicklistValues(trx, tenantId, field.id, input.picklistValues ?? null, settings);
    }
    await this.applyFieldPermissions(trx, tenantId, field, input.fieldPermissions);
    await grantDefaultFieldPermissions(trx, tenantId, [field.id]);
    if (input.addToLayout) await addToLayout(trx, tenantId, object, field.id);
    // Every master gets its value in the background (再計算中 until ready).
    if (field.type === 'roll_up_summary') {
      await this.rollUps.requestRecalculation(trx, tenantId, [field.id]);
    }

    return this.detail(trx, object, await findField(trx, object.id, field.api_name));
  }

  /**
   * Changes what is sent. The type and api_name never change; on a standard
   * field (and the record-name field) only labels, description, help text,
   * history tracking, field-level security and the layout can change.
   */
  async update(
    objectApiName: string,
    fieldApiName: string,
    input: UpdateFieldInput,
  ): Promise<FieldDetail> {
    this.permissions.assertCanCustomize();
    const trx = this.tenantDb.trx();
    const { tenantId } = this.tenantDb.auth();
    const object = await findObject(trx, objectApiName, 'update');
    const field = await findField(trx, object.id, fieldApiName, 'update');

    const fixed: FieldError[] = [];
    if (input.type !== undefined && input.type !== field.type) {
      fixed.push({ path: 'type', code: 'FIELD_NOT_EDITABLE' });
    }
    if (
      input.apiName !== undefined &&
      !(
        typeof input.apiName === 'string' &&
        input.apiName.trim().toLowerCase() === field.api_name.toLowerCase()
      )
    ) {
      fixed.push({ path: 'apiName', code: 'FIELD_NOT_EDITABLE' });
    }
    if (fixed.length > 0) throw invalid(fixed);

    const sent = (Object.keys(input) as (keyof UpdateFieldInput)[]).filter(
      (k) => input[k] !== undefined && k !== 'type' && k !== 'apiName',
    );
    if (!field.is_custom) {
      const editable: readonly string[] = STANDARD_FIELD_EDITABLE_KEYS;
      const refused = sent.filter((k) => !editable.includes(k));
      if (refused.length > 0) {
        throw new AppError(
          400,
          'FIELD_STANDARD_SETTING_NOT_EDITABLE',
          {},
          refused.map((path) => ({ path, code: 'FIELD_NOT_EDITABLE' as const })),
          { settings: refused },
        );
      }
    }

    // Type settings: the current ones merged with the change, validated again.
    const current = joinFieldSettings(field.type, field, field.config);
    let settings = current;
    if (input.settings !== undefined) {
      const immutable: FieldError[] = IMMUTABLE_SETTINGS.filter(
        (k) => k in input.settings! && input.settings![k] !== current[k],
      ).map((k) => ({ path: `settings.${k}`, code: 'FIELD_NOT_EDITABLE' }));
      if (immutable.length > 0) throw invalid(immutable);
      const merged = { ...current, ...input.settings };
      const parsed = safeParseFieldConfig(field.type, merged);
      if (!parsed.success) {
        throw invalid(
          toFieldErrors(parsed.error.issues, merged).map((e) => ({
            ...e,
            path: e.path ? `settings.${e.path}` : 'settings',
          })),
        );
      }
      settings = parsed.data as Record<string, unknown>;
    }

    const required = input.required ?? field.required;
    const defaultValue =
      input.defaultValue !== undefined ? input.defaultValue : field.default_value;
    const optionIssues = fieldOptionIssues({
      type: field.type,
      required: input.required,
      defaultValue,
      settings,
      picklistValues: input.picklistValues,
      picklistValuesRequired: false,
    });
    // Also when only the settings change (e.g. a required lookup set to clear).
    if (input.required === undefined) {
      optionIssues.push(...lookupOnDeleteIssues({ type: field.type, required, settings }));
    }
    if (optionIssues.length > 0) throw invalid(optionIssues);

    // Only turning it on is checked: a field already tracked stays editable.
    if (input.trackHistory && !field.track_history) {
      await this.checkHistoryTracking(trx, object.id, field.type, field.system_column);
    }

    const inLayout = input.inLayout ?? field.in_layout;
    if (required && !inLayout) {
      throw invalid([
        {
          path: input.inLayout !== undefined ? 'inLayout' : 'required',
          code: 'FIELD_REQUIRED_IN_LAYOUT',
        },
      ]);
    }

    if (input.settings !== undefined) {
      settings = await this.checkTypeRules(trx, object, {
        id: field.id,
        apiName: field.api_name,
        type: field.type,
        settings,
      });
    }

    // Shrinking the length below a stored value would cut data: refused.
    // (The object row is locked FOR UPDATE, so no record changes meanwhile.)
    const newLength = settings.length;
    if (
      CHARACTER_LENGTH_TYPES.includes(field.type) &&
      typeof newLength === 'number' &&
      field.length !== null &&
      newLength < field.length
    ) {
      const longest =
        field.type === 'encrypted_text'
          ? await longestEncryptedValue(
              trx,
              { tenantId, fieldId: field.id },
              object.id,
              field.api_name,
            )
          : await longestStoredValue(trx, object.id, field.api_name);
      if (longest > newLength) {
        throw new AppError(
          409,
          'FIELD_LENGTH_BELOW_DATA',
          { max: longest },
          [{ path: 'settings.length', code: 'FIELD_LENGTH_BELOW_DATA', params: { max: longest } }],
          { maxStoredLength: longest },
        );
      }
    }

    const set: Record<string, unknown> = {};
    if (input.labelJa !== undefined) set.label_ja = input.labelJa;
    if (input.labelEn !== undefined) set.label_en = input.labelEn;
    if (input.description !== undefined) set.description = input.description;
    if (input.helpText !== undefined) set.help_text = input.helpText;
    if (input.required !== undefined) set.required = input.required;
    if (input.defaultValue !== undefined) set.default_value = input.defaultValue;
    if (input.trackHistory !== undefined) set.track_history = input.trackHistory;
    if (input.settings !== undefined) {
      const { columns, config } = splitFieldSettings(settings);
      Object.assign(set, columns, { config: JSON.stringify(config) });
      // A new starting number restarts the counter (like the record name's).
      if (
        field.type === 'auto_number' &&
        input.settings.starting_number !== undefined &&
        settings.starting_number !== current.starting_number
      ) {
        set.auto_number_next = String(settings.starting_number);
      }
    }
    if (Object.keys(set).length > 0) {
      try {
        await trx.updateTable('field_definitions').set(set).where('id', '=', field.id).execute();
      } catch (error) {
        throw duplicateValuesError(error) ?? error;
      }
    }

    if (
      PICKLIST_FIELD_TYPES.includes(field.type) &&
      (input.picklistValues !== undefined || input.settings !== undefined)
    ) {
      await syncPicklistValues(trx, tenantId, field.id, input.picklistValues ?? null, settings);
    }
    await this.applyFieldPermissions(trx, tenantId, field, input.fieldPermissions);
    if (input.inLayout !== undefined && input.inLayout !== field.in_layout) {
      if (input.inLayout) await addToLayout(trx, tenantId, object, field.id);
      else await removeFromLayout(trx, field.id);
    }
    if (
      field.type === 'roll_up_summary' &&
      ROLL_UP_CALCULATION_SETTINGS.some((k) => settings[k] !== current[k])
    ) {
      await this.rollUps.requestRecalculation(trx, tenantId, [field.id]);
    }

    return this.detail(trx, object, await findField(trx, object.id, field.api_name));
  }

  /**
   * Whether one more field of the object may track its history: a type people
   * enter, and at most HISTORY_LIMITS.trackedFieldsPerObject fields (400
   * otherwise). The object row is locked FOR UPDATE, so requests at the same
   * time cannot pass the limit together.
   */
  private async checkHistoryTracking(
    trx: Trx,
    objectId: string,
    type: FieldTypeKey,
    systemColumn: SystemColumn | null = null,
  ): Promise<void> {
    const refuse = (code: 'FIELD_HISTORY_NOT_SUPPORTED' | 'FIELD_HISTORY_LIMIT') => {
      const params = { max: HISTORY_LIMITS.trackedFieldsPerObject };
      // The code is also the main error: the wizard shows no error at the checkbox.
      return new AppError(400, code, params, [{ path: 'trackHistory', code, params }]);
    };
    if (!canTrackHistory(type, systemColumn)) throw refuse('FIELD_HISTORY_NOT_SUPPORTED');
    const { n } = await trx
      .selectFrom('field_definitions')
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .where('object_id', '=', objectId)
      .where('track_history', '=', true)
      .executeTakeFirstOrThrow();
    if (Number(n) >= HISTORY_LIMITS.trackedFieldsPerObject) throw refuse('FIELD_HISTORY_LIMIT');
  }

  /**
   * Setup action: recalculates every master of a roll-up summary field in
   * the background (e.g. after a failure). 400 FIELD_NOT_ROLL_UP otherwise.
   */
  async recalculate(objectApiName: string, fieldApiName: string): Promise<FieldDetail> {
    this.permissions.assertCanCustomize();
    const trx = this.tenantDb.trx();
    const { tenantId } = this.tenantDb.auth();
    const object = await findObject(trx, objectApiName);
    const field = await findField(trx, object.id, fieldApiName, 'update');
    if (field.type !== 'roll_up_summary') {
      throw new AppError(400, 'FIELD_NOT_ROLL_UP', {}, [
        { path: 'type', code: 'FIELD_NOT_ROLL_UP' },
      ]);
    }
    await this.rollUps.requestRecalculation(trx, tenantId, [field.id]);
    return this.detail(trx, object, await findField(trx, object.id, field.api_name));
  }

  /**
   * Deletes a custom field with its picklist values, layout items and
   * field-level security (cascade), and removes its values from records. Refused (409) for standard fields and
   * the record-name field, and while a formula or roll-up summary uses it.
   */
  async remove(objectApiName: string, fieldApiName: string): Promise<void> {
    this.permissions.assertCanCustomize();
    const trx = this.tenantDb.trx();
    const object = await findObject(trx, objectApiName, 'update');
    const field = await findField(trx, object.id, fieldApiName, 'update');
    if (!field.is_custom || field.is_name_field) {
      throw new AppError(409, 'FIELD_STANDARD_PROTECTED');
    }
    const referencedBy = await fieldReferences(trx, object, field);
    if (referencedBy.length > 0) {
      throw new AppError(409, 'FIELD_IN_USE', {}, [], { referencedBy });
    }
    // The trigger of migration 0008 drops the field's unique index with it. List views lose
    // the column; a filter on the field makes its view "needs fixing" (migration 0017).
    await trx.deleteFrom('field_definitions').where('id', '=', field.id).execute();
    await removeFieldValues(trx, object.id, field.api_name);
    // The object's other master-detail field (if any) now decides the owners.
    if (field.type === 'master_detail') {
      const { tenantId, userId } = this.tenantDb.auth();
      await syncOwnersOfObject(trx, { tenantId, userId, now: new Date() }, object.id);
    }
  }

  /**
   * Every list view (of any user) that uses the field. Admins only: the names
   * and owners of private views are shown so the admin can tell them.
   */
  async listViewUsage(objectApiName: string, fieldApiName: string): Promise<FieldListViewUsage[]> {
    this.permissions.assertCanCustomize();
    const trx = this.tenantDb.trx();
    const { userId } = this.tenantDb.auth();
    const object = await findObject(trx, objectApiName);
    const field = await findField(trx, object.id, fieldApiName);
    const reader = await trx
      .selectFrom('users')
      .select('locale')
      .where('id', '=', userId)
      .executeTakeFirst();
    const inFilter = sql<boolean>`exists (
      select 1 from list_view_filters f where f.list_view_id = v.id and f.field_id = ${field.id}
    )`;
    const rows = await trx
      .selectFrom('list_views as v')
      .innerJoin('users as u', 'u.id', 'v.owner_id')
      .select(['v.id', 'v.name', 'v.shared', 'u.last_name', 'u.first_name'])
      .select(inFilter.as('in_filter'))
      .where('v.object_id', '=', object.id)
      .where(
        sql<boolean>`(
          ${inFilter}
          or ${field.id} in (v.sort_field_id, v.kanban_group_field_id, v.kanban_sum_field_id)
          or exists (
            select 1 from list_view_columns c where c.list_view_id = v.id and c.field_id = ${field.id}
          )
        )`,
      )
      .orderBy('v.name')
      .orderBy('v.id')
      .execute();
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      shared: r.shared,
      ownerName: formatUserName(
        { lastName: r.last_name, firstName: r.first_name },
        reader?.locale ?? 'ja',
      ),
      inFilter: r.in_filter,
    }));
  }

  /**
   * Sets the fields of the default page layout: the listed fields in that
   * order; every other field is hidden. Required fields must be listed.
   */
  async updateLayout(objectApiName: string, input: UpdateLayoutInput): Promise<PageLayoutSummary> {
    this.permissions.assertCanCustomize();
    const trx = this.tenantDb.trx();
    const { tenantId } = this.tenantDb.auth();
    const object = await findObject(trx, objectApiName, 'update');
    const fields = await trx
      .selectFrom('field_definitions')
      .select(['id', 'api_name', 'required'])
      .where('object_id', '=', object.id)
      .execute();
    const byName = new Map(fields.map((f) => [f.api_name.toLowerCase(), f]));

    const errors: FieldError[] = [];
    const listed: string[] = [];
    const seen = new Set<string>();
    input.fields.forEach((name, index) => {
      const field = byName.get(name.trim().toLowerCase());
      if (!field) {
        errors.push({ path: `fields.${index}`, code: 'FIELD_INVALID_REFERENCE' });
      } else if (seen.has(field.id)) {
        errors.push({ path: `fields.${index}`, code: 'FIELD_DUPLICATE' });
      } else {
        seen.add(field.id);
        listed.push(field.id);
      }
    });
    if (errors.length > 0) throw invalid(errors);
    const missing = fields.filter((f) => f.required && !seen.has(f.id)).map((f) => f.api_name);
    if (missing.length > 0) {
      throw invalid([{ path: 'fields', code: 'FIELD_REQUIRED_IN_LAYOUT' }], { missing });
    }

    const layoutId = await layoutIdOf(trx, tenantId, object);
    // Required fields (the record name included) are always listed, so the
    // name-field protection trigger never fires here.
    await trx
      .deleteFrom('page_layout_items')
      .where('layout_id', '=', layoutId)
      .where('field_id', 'not in', listed)
      .execute();
    await trx
      .insertInto('page_layout_items')
      .values(
        listed.map((fieldId, i) => ({
          tenant_id: tenantId,
          object_id: object.id,
          layout_id: layoutId,
          field_id: fieldId,
          sort_order: (i + 1) * 10,
        })),
      )
      .onConflict((oc) =>
        oc
          .columns(['layout_id', 'field_id'])
          .doUpdateSet((eb) => ({ sort_order: eb.ref('excluded.sort_order') })),
      )
      .execute();
    await trx
      .updateTable('field_definitions')
      .set({ in_layout: true })
      .where('object_id', '=', object.id)
      .where('id', 'in', listed)
      .execute();
    await trx
      .updateTable('field_definitions')
      .set({ in_layout: false })
      .where('object_id', '=', object.id)
      .where('id', 'not in', listed)
      .execute();

    return (await defaultLayoutSummary(trx, object.id))!;
  }

  // --- rules ------------------------------------------------------------------------

  /**
   * Rules that need the database, per type. Returns the settings to store
   * (e.g. the roll-up's field_to_aggregate with its exact api_name).
   * Relationship targets never change, so lookup / master-detail are checked
   * on create only.
   */
  private async checkTypeRules(
    trx: Trx,
    object: ObjectRow,
    field: {
      id: string | null;
      apiName: string;
      type: FieldTypeKey;
      settings: Record<string, unknown>;
    },
  ): Promise<Record<string, unknown>> {
    const settings = { ...field.settings };
    const creating = field.id === null;

    switch (field.type) {
      case 'lookup': {
        // A lookup may point at its own object (self lookup).
        if (creating) await lockRelatedObject(trx, settings.related_object_id);
        break;
      }
      case 'master_detail': {
        if (!creating) break;
        if (!object.is_custom) {
          throw invalid([{ path: 'type', code: 'FIELD_MASTER_DETAIL_CUSTOM_ONLY' }]);
        }
        const masterId = String(settings.related_object_id);
        if (masterId === object.id) {
          throw invalid([{ path: 'settings.related_object_id', code: 'FIELD_MASTER_DETAIL_SELF' }]);
        }
        await lockRelatedObject(trx, masterId);
        const existing = await trx
          .selectFrom('field_definitions')
          .select((eb) => eb.fn.countAll<string>().as('count'))
          .where('object_id', '=', object.id)
          .where('type', '=', 'master_detail')
          .executeTakeFirstOrThrow();
        if (Number(existing.count) >= MAX_MASTER_DETAIL_PER_OBJECT) {
          throw invalid([{ path: 'type', code: 'FIELD_MASTER_DETAIL_LIMIT' }]);
        }
        await checkMasterDetailChain(trx, object.id, masterId);
        break;
      }
      case 'roll_up_summary': {
        await checkRollUp(trx, object, settings);
        break;
      }
      case 'formula': {
        await checkFormula(trx, object, field, settings);
        break;
      }
      default:
        break;
    }
    return settings;
  }

  /**
   * Stores the field-level security sent for some profiles (other profiles
   * keep their rows / get the defaults). Read-only implies visible; computed
   * types (formula, auto number, roll-up) are always read-only.
   */
  private async applyFieldPermissions(
    trx: Trx,
    tenantId: string,
    field: Pick<FieldRow, 'id' | 'type' | 'system_column'>,
    rows: FieldPermissionInput[] | undefined,
  ): Promise<void> {
    if (!rows?.length) return;
    const profiles = await trx
      .selectFrom('profiles')
      .select('id')
      .where(
        'id',
        'in',
        rows.map((r) => r.profileId),
      )
      .execute();
    const known = new Set(profiles.map((p) => p.id));
    const unknown: FieldError[] = rows.flatMap((r, i) =>
      known.has(r.profileId)
        ? []
        : [{ path: `fieldPermissions.${i}.profileId`, code: 'FIELD_INVALID_REFERENCE' as const }],
    );
    if (unknown.length > 0) throw invalid(unknown);

    const computed = isComputedField(field.type, field.system_column);
    await trx
      .insertInto('field_permissions')
      .values(
        rows.map((r) => ({
          tenant_id: tenantId,
          profile_id: r.profileId,
          field_id: field.id,
          visible: r.visible || r.readOnly,
          read_only: r.readOnly || computed,
        })),
      )
      .onConflict((oc) =>
        oc.columns(['tenant_id', 'profile_id', 'field_id']).doUpdateSet((eb) => ({
          visible: eb.ref('excluded.visible'),
          read_only: eb.ref('excluded.read_only'),
        })),
      )
      .execute();
  }

  private async detail(trx: Trx, object: ObjectRow, field: FieldRow): Promise<FieldDetail> {
    const values = await picklistValuesByField(trx, [field.id]);
    const permissions = await trx
      .selectFrom('profiles as p')
      .leftJoin('field_permissions as fp', (join) =>
        join
          .onRef('fp.tenant_id', '=', 'p.tenant_id')
          .onRef('fp.profile_id', '=', 'p.id')
          .on('fp.field_id', '=', field.id),
      )
      .select([
        'p.id',
        'p.api_name',
        'p.label_ja',
        'p.label_en',
        'p.is_admin',
        'fp.visible',
        'fp.read_only',
      ])
      .orderBy('p.is_admin', 'desc')
      .orderBy('p.label_en')
      .execute();
    return {
      ...toFieldSummary(field, values.get(field.id) ?? []),
      objectApiName: object.api_name,
      fieldPermissions: permissions.map((p) => ({
        profileId: p.id,
        profileApiName: p.api_name,
        profileLabelJa: p.label_ja,
        profileLabelEn: p.label_en,
        isAdmin: p.is_admin,
        visible: p.visible ?? false,
        readOnly: p.read_only ?? false,
      })),
    };
  }
}

// --- rule helpers -----------------------------------------------------------------------

/** Locks the related object FOR SHARE; 400 when it does not exist in this tenant. */
async function lockRelatedObject(trx: Trx, id: unknown): Promise<ObjectRow> {
  const row = typeof id === 'string' ? await findObjectById(trx, id, 'share') : undefined;
  if (!row) {
    throw invalid([{ path: 'settings.related_object_id', code: 'FIELD_INVALID_REFERENCE' }]);
  }
  return row;
}

/**
 * A new master-detail relationship detail → master must not create a cycle,
 * and no chain of master-detail relationships may hold more than 3 objects
 * (master → detail → subdetail).
 */
async function checkMasterDetailChain(trx: Trx, detailId: string, masterId: string): Promise<void> {
  const edges = await trx
    .selectFrom('field_definitions')
    .select(['object_id', sql<string>`config ->> 'related_object_id'`.as('master_id')])
    .where('type', '=', 'master_detail')
    .execute();
  const masters = new Map<string, string[]>();
  const details = new Map<string, string[]>();
  for (const e of edges) {
    masters.set(e.object_id, [...(masters.get(e.object_id) ?? []), e.master_id]);
    details.set(e.master_id, [...(details.get(e.master_id) ?? []), e.object_id]);
  }

  // Cycle: the new detail is already the master (or a master's master …) of the new master.
  const stack = [masterId];
  const seen = new Set<string>();
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (id === detailId) {
      throw invalid([{ path: 'settings.related_object_id', code: 'FIELD_MASTER_DETAIL_CIRCULAR' }]);
    }
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...(masters.get(id) ?? []));
  }

  // Objects in the longest chain through the new relationship.
  const depth = (graph: Map<string, string[]>, start: string): number => {
    const memo = new Map<string, number>();
    const walk = (id: string, path: Set<string>): number => {
      const cached = memo.get(id);
      if (cached !== undefined) return cached;
      let best = 0;
      for (const next of graph.get(id) ?? []) {
        if (!path.has(next)) best = Math.max(best, walk(next, new Set(path).add(next)));
      }
      memo.set(id, best + 1);
      return best + 1;
    };
    return walk(start, new Set([start]));
  };
  if (depth(masters, masterId) + depth(details, detailId) > MAX_MASTER_DETAIL_LEVELS) {
    throw invalid([{ path: 'settings.related_object_id', code: 'FIELD_MASTER_DETAIL_TOO_DEEP' }]);
  }
}

/**
 * A roll-up summary lives on the master of a master-detail relationship with
 * the summarized (detail) object — standard masters such as Account included.
 * relationship_field_id is the detail's master-detail field to this object:
 * chosen automatically when there is only one, required when there are two
 * (400 FIELD_ROLL_UP_RELATIONSHIP_REQUIRED). SUM / MIN / MAX need a number,
 * currency or percent field of the detail.
 */
async function checkRollUp(
  trx: Trx,
  object: ObjectRow,
  settings: Record<string, unknown>,
): Promise<void> {
  const childId = settings.summarized_object_id;
  const child =
    typeof childId === 'string' ? await findObjectById(trx, childId, 'share') : undefined;
  if (!child) {
    throw invalid([{ path: 'settings.summarized_object_id', code: 'FIELD_INVALID_REFERENCE' }]);
  }
  const relationships = await trx
    .selectFrom('field_definitions')
    .select('id')
    .where('object_id', '=', child.id)
    .where('type', '=', 'master_detail')
    .where(sql<string>`config ->> 'related_object_id'`, '=', object.id)
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  if (relationships.length === 0) {
    throw invalid([{ path: 'settings.summarized_object_id', code: 'FIELD_ROLL_UP_NOT_MASTER' }]);
  }
  const chosen = settings.relationship_field_id;
  if (chosen === undefined) {
    if (relationships.length > 1) {
      throw invalid([
        { path: 'settings.relationship_field_id', code: 'FIELD_ROLL_UP_RELATIONSHIP_REQUIRED' },
      ]);
    }
    settings.relationship_field_id = relationships[0]!.id;
  } else if (!relationships.some((r) => r.id === chosen)) {
    throw invalid([
      { path: 'settings.relationship_field_id', code: 'FIELD_ROLL_UP_RELATIONSHIP_INVALID' },
    ]);
  }
  if (settings.function === 'COUNT') return;

  const target = await findFieldOrNull(trx, child.id, String(settings.field_to_aggregate));
  if (!target) {
    throw invalid([{ path: 'settings.field_to_aggregate', code: 'FIELD_INVALID_REFERENCE' }]);
  }
  if (!NUMERIC_FIELD_TYPES.includes(target.type)) {
    throw invalid([
      { path: 'settings.field_to_aggregate', code: 'FIELD_ROLL_UP_FIELD_NOT_NUMERIC' },
    ]);
  }
  settings.field_to_aggregate = target.api_name;
}

/**
 * Full formula check with the formula engine: syntax, references to fields
 * of the same object, field types and argument types, the field's return
 * type, and circular references (directly or through other formula fields).
 * Any error → 400 with `details.formulaError` (code, position, ja/en message).
 */
async function checkFormula(
  trx: Trx,
  object: ObjectRow,
  field: { apiName: string },
  settings: Record<string, unknown>,
): Promise<void> {
  const result = await checkObjectFormula(trx, object, {
    formula: String(settings.formula),
    returnType: settings.return_type as FormulaReturnType,
    fieldApiName: field.apiName,
  });
  if (!result.ok) {
    throw invalid([formulaFieldError(result.error)], { formulaError: result.error });
  }
}

/**
 * Formula and roll-up summary fields that use the field (409 FIELD_IN_USE
 * when any): formulas of the object, formulas of any object that reach it or
 * go through it (lookup / master-detail) across relationships, roll-ups.
 */
async function fieldReferences(
  trx: Trx,
  object: ObjectRow,
  field: FieldRow,
): Promise<FieldReference[]> {
  const name = field.api_name.toLowerCase();
  const out: FieldReference[] = [];
  const ref = (
    o: { api_name: string; label_ja: string; label_en: string },
    f: { api_name: string; label_ja: string; label_en: string; type: FieldTypeKey },
    reason: FieldReference['reason'],
  ): FieldReference => ({
    objectApiName: o.api_name,
    objectLabelJa: o.label_ja,
    objectLabelEn: o.label_en,
    fieldApiName: f.api_name,
    fieldLabelJa: f.label_ja,
    fieldLabelEn: f.label_en,
    type: f.type,
    reason,
  });

  // Formulas of the same object.
  const formulas = await trx
    .selectFrom('field_definitions')
    .selectAll()
    .where('object_id', '=', object.id)
    .where('type', '=', 'formula')
    .where('id', '<>', field.id)
    .orderBy('api_name')
    .execute();
  for (const f of formulas) {
    const references = extractFieldReferences(String(f.config.formula ?? ''));
    if (references.some((r) => r.toLowerCase() === name)) {
      out.push(ref(object, f, 'formula'));
    }
  }

  // Formulas (of any object) that go through this field or read it across a
  // relationship: Company__r.Name uses Company__c (and the parent's Name).
  const listed = new Set(
    formulas
      .filter((f) =>
        extractFieldReferences(String(f.config.formula ?? '')).some(
          (r) => r.toLowerCase() === name,
        ),
      )
      .map((f) => f.id),
  );
  for (const cross of await crossObjectFormulas(trx)) {
    if (cross.field.id === field.id || listed.has(cross.field.id)) continue;
    if (cross.fieldIds.has(field.id)) {
      listed.add(cross.field.id);
      out.push(ref(cross.object, cross.field, 'formula'));
    }
  }

  // Roll-up summaries (on masters) that summarize this object.
  const rollUps = await trx
    .selectFrom('field_definitions as f')
    .innerJoin('object_definitions as o', (join) =>
      join.onRef('o.tenant_id', '=', 'f.tenant_id').onRef('o.id', '=', 'f.object_id'),
    )
    .select([
      'f.api_name',
      'f.label_ja',
      'f.label_en',
      'f.type',
      'f.object_id',
      'f.config',
      'o.api_name as object_api_name',
      'o.label_ja as object_label_ja',
      'o.label_en as object_label_en',
    ])
    .where('f.type', '=', 'roll_up_summary')
    .where(sql<string>`f.config ->> 'summarized_object_id'`, '=', object.id)
    .orderBy('o.api_name')
    .orderBy('f.api_name')
    .execute();

  // Masters that stay connected to this object when the field is deleted.
  const otherMasters = new Set(
    (
      await trx
        .selectFrom('field_definitions')
        .select(sql<string>`config ->> 'related_object_id'`.as('master_id'))
        .where('object_id', '=', object.id)
        .where('type', '=', 'master_detail')
        .where('id', '<>', field.id)
        .execute()
    ).map((r) => r.master_id),
  );
  const masterId = field.type === 'master_detail' ? String(field.config.related_object_id) : null;

  for (const r of rollUps) {
    const o = {
      api_name: r.object_api_name,
      label_ja: r.object_label_ja,
      label_en: r.object_label_en,
    };
    const aggregated = r.config.field_to_aggregate;
    const relationship = r.config.relationship_field_id;
    if (typeof aggregated === 'string' && aggregated.toLowerCase() === name) {
      out.push(ref(o, r, 'roll_up_field'));
    } else if (
      typeof relationship === 'string'
        ? relationship === field.id
        : r.object_id === masterId && !otherMasters.has(masterId)
    ) {
      out.push(ref(o, r, 'roll_up_relationship'));
    }
  }
  return out;
}

// --- picklist values ------------------------------------------------------------------

/**
 * Makes the field's active picklist values match `desired` (in order); null
 * keeps the current active values and only re-applies sorting / the default.
 * Values are matched by api_name ignoring case: a value left out becomes
 * inactive (records may still hold it), a value added again is reactivated
 * (same row, same stored api_name).
 *
 * TODO(M4): inactive values cannot be chosen on new records but are still
 * shown on existing records.
 */
async function syncPicklistValues(
  trx: Trx,
  tenantId: string,
  fieldId: string,
  desired: PicklistValueInput[] | null,
  settings: Record<string, unknown>,
): Promise<void> {
  const existing = await trx
    .selectFrom('picklist_values')
    .selectAll()
    .where('field_id', '=', fieldId)
    .orderBy('sort_order')
    .orderBy('api_name')
    .execute();
  const byKey = new Map(existing.map((v) => [v.api_name.toLowerCase(), v]));

  let list: PicklistValueInput[] =
    desired ??
    existing
      .filter((v) => v.is_active)
      .map((v) => ({ apiName: v.api_name, labelJa: v.label_ja, labelEn: v.label_en }));
  if (settings.sort_alphabetically === true) {
    list = [...list].sort((a, b) => a.apiName.localeCompare(b.apiName, 'ja'));
  }
  const firstIsDefault = settings.first_value_default === true;

  const kept = new Set<string>();
  for (const [i, v] of list.entries()) {
    const key = v.apiName.toLowerCase();
    kept.add(key);
    const row = byKey.get(key);
    const common = {
      sort_order: (i + 1) * 10,
      is_default: firstIsDefault && i === 0,
      is_active: true,
    };
    if (row) {
      await trx
        .updateTable('picklist_values')
        .set({
          ...common,
          ...(v.labelJa !== undefined ? { label_ja: v.labelJa } : {}),
          ...(v.labelEn !== undefined ? { label_en: v.labelEn } : {}),
        })
        .where('id', '=', row.id)
        .execute();
    } else {
      await trx
        .insertInto('picklist_values')
        .values({
          tenant_id: tenantId,
          field_id: fieldId,
          api_name: v.apiName,
          label_ja: v.labelJa ?? v.apiName,
          label_en: v.labelEn ?? v.apiName,
          ...common,
        })
        .execute();
    }
  }
  const dropped = existing.filter((v) => !kept.has(v.api_name.toLowerCase())).map((v) => v.id);
  if (dropped.length > 0) {
    await trx
      .updateTable('picklist_values')
      .set({ is_active: false, is_default: false })
      .where('id', 'in', dropped)
      .execute();
  }
}

// --- layout ---------------------------------------------------------------------------

/** The object's default layout id (created when missing). */
async function layoutIdOf(trx: Trx, tenantId: string, object: ObjectRow): Promise<string> {
  return ensureDefaultLayout(trx, tenantId, object.id, {
    api_name: `${object.api_name.replace(/__c$/, '')}_Layout`,
    label_ja: `${object.label_ja}レイアウト`,
    label_en: `${object.label_en} Layout`,
  });
}

/** Adds the field at the end of the default layout and marks it in_layout. */
async function addToLayout(
  trx: Trx,
  tenantId: string,
  object: ObjectRow,
  fieldId: string,
): Promise<void> {
  const layoutId = await layoutIdOf(trx, tenantId, object);
  const last = await trx
    .selectFrom('page_layout_items as i')
    .innerJoin('field_definitions as f', (join) =>
      join.onRef('f.tenant_id', '=', 'i.tenant_id').onRef('f.id', '=', 'i.field_id'),
    )
    .select(['i.id', 'i.sort_order', 'f.system_column'])
    .where('i.layout_id', '=', layoutId)
    .orderBy('i.sort_order', 'desc')
    .orderBy('f.api_name', 'desc')
    .executeTakeFirst();
  const sortOrder = (last?.sort_order ?? 0) + 10;
  // OwnerId stays the last field when it is last now (the default layout).
  if (last?.system_column === 'owner_id') {
    await trx
      .updateTable('page_layout_items')
      .set({ sort_order: sortOrder + 10 })
      .where('id', '=', last.id)
      .execute();
  }
  await trx
    .insertInto('page_layout_items')
    .values({
      tenant_id: tenantId,
      object_id: object.id,
      layout_id: layoutId,
      field_id: fieldId,
      sort_order: sortOrder,
    })
    .onConflict((oc) => oc.columns(['layout_id', 'field_id']).doNothing())
    .execute();
  await trx
    .updateTable('field_definitions')
    .set({ in_layout: true })
    .where('id', '=', fieldId)
    .execute();
}

async function removeFromLayout(trx: Trx, fieldId: string): Promise<void> {
  await trx.deleteFrom('page_layout_items').where('field_id', '=', fieldId).execute();
  await trx
    .updateTable('field_definitions')
    .set({ in_layout: false })
    .where('id', '=', fieldId)
    .execute();
}

function apiNameTaken(): AppError {
  return new AppError(409, 'FIELD_API_NAME_TAKEN', {}, [
    { path: 'apiName', code: 'FIELD_API_NAME_TAKEN' },
  ]);
}
