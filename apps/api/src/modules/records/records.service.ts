import { Injectable } from '@nestjs/common';
import {
  defaultFieldValue,
  FIELD_TYPES,
  formatFieldValue,
  isComputedField,
  maskEncryptedValue,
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
  type RecordDeletePreview,
  type RecordDeleteResult,
  RELATED_LIST_PREVIEW_SIZE,
  type RelatedListInfo,
  type RelatedListPage,
  type RelatedListsResponse,
  SORTABLE_FIELD_TYPES,
  type SystemColumn,
  summarizeDeleteImpacts,
  userRefDisplay,
  validateFieldValue,
} from '@novacrm/shared';
import { type RawBuilder, sql, type Selectable, type Transaction } from 'kysely';
import { z } from 'zod';
import { AppError, type FieldError } from '../../common/app-error';
import type { AuthContext } from '../../common/http';
import type { Database, RecordsTable } from '../../database/database';
import { translateAll } from '../../i18n/messages';
import { TenantDbService } from '../../database/tenant-db.service';
import { findObjectOrNull, type ObjectRow } from '../metadata/metadata-rows';
import { PermissionService } from '../permissions/permission.service';
import {
  initializeNewMasters,
  lockMastersOfDetail,
  recalculateForDetailChanges,
} from '../rollups/rollup-engine';
import { decryptFieldValue, encryptFieldValue } from './field-crypto';
import { FormulaValues } from './formula-values';
import { applyDelete, collectDeleteSet, lockDeleteSet, planDelete } from './record-delete';
import { loadListViews, resolveListView } from './list-view-store';
import { encodeCursor, parseListQuery, type SortSpec, typedExpr } from './record-query';
import { loadRecordFields, type RecordField, storedValue } from './record-fields';
import { writeFieldHistory } from './record-history';
import { syncDetailOwners } from './record-owner';
import { loadUserRefs } from './user-refs';
import { duplicateValueError, insertRecords } from './record-store';
import { sanitizeRichText } from './rich-text';

type Trx = Transaction<Database>;
export type RecordRow = Selectable<RecordsTable>;

/** Everything one request needs about the object it works on. */
export interface ObjectScope {
  trx: Trx;
  auth: AuthContext;
  object: ObjectRow;
  fields: RecordField[];
  viewEncrypted: boolean;
  locale: RecordLocale;
  timeZone: string;
  /**
   * Objects whose records the caller may read (lookup names, references,
   * related lists), by id: read permission, deployment status and the
   * master-detail rule.
   */
  readable: (objectId: string) => Promise<boolean>;
}

/** A lookup / master-detail field of another object pointing at the scope's object. */
interface ChildRelationshipRow {
  object: ObjectRow;
  fieldId: string;
  fieldApiName: string;
  type: 'lookup' | 'master_detail';
  config: Record<string, unknown>;
}

/** A related list the caller may see: the child object's scope and how to find the children. */
interface RelatedScope {
  scope: ObjectScope;
  info: RelatedListInfo;
  /** Live children of the record `id` (records.data @> { field: id }, GIN index). */
  childrenOf: (id: string) => RawBuilder<boolean>;
}

const isComputed = (f: RecordField) => isComputedField(f.type, f.systemColumn);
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
 * Detail objects of master-detail relationships also need access to their
 * masters (PermissionService.masterAccess, 403 otherwise).
 * Deletes follow the relationships (record-delete.ts): master-detail details
 * are deleted too, lookups are cleared or forbid the delete (409).
 * Roll-up summaries of the masters are recalculated in the same
 * transaction after every create, update (aggregated value or master
 * changed) and delete (cascades included) of a detail (rollup-engine.ts).
 * Formula fields are computed when records are read (formula-values.ts):
 * parent records of cross-object formulas are loaded in batches.
 * System fields (OwnerId, CreatedById, …) are columns of records. The owner of
 * a master-detail detail is always its master's owner (record-owner.ts).
 * Field history is written with the change, in the same transaction
 * (record-history.ts), and read by RecordHistoryService.
 */
@Injectable()
export class RecordsService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly permissions: PermissionService,
  ) {}

  async list(objectApiName: string, query: Record<string, unknown>): Promise<RecordListResponse> {
    const scope = await this.scope(objectApiName, 'read', single(query.locale));
    return this.listIn(scope, query);
  }

  /** A page of the scope's live records matching `query` and the `extra` conditions. */
  private async listIn(
    scope: ObjectScope,
    query: Record<string, unknown>,
    extra: RawBuilder<boolean>[] = [],
  ): Promise<RecordListResponse> {
    const { limit, sort, after, base } = await this.prepareList(scope, query, extra);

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

  /**
   * The records of a list: its view (`view=`), search, filters, `extra`
   * conditions and order. Shared by the list, the Kanban board and the CSV export.
   */
  async prepareList(
    scope: ObjectScope,
    query: Record<string, unknown>,
    extra: RawBuilder<boolean>[] = [],
  ) {
    const readableTargets = new Map<string, boolean>();
    for (const f of scope.fields) {
      if (f.relatedObjectId) readableTargets.set(f.id, await scope.readable(f.relatedObjectId));
    }
    const sortable = (f: RecordField) =>
      SORTABLE_FIELD_TYPES.includes(f.type) &&
      (!f.relatedObjectId || readableTargets.get(f.id) === true);
    const view = await this.viewConditions(scope, single(query.view), sortable);
    const { limit, sort, where, after } = parseListQuery(query, scope.fields, sortable, view.sort);
    let base = scope.trx
      .selectFrom('records as r')
      .where('r.object_id', '=', scope.object.id)
      .where('r.is_deleted', '=', false);
    for (const condition of [...extra, ...view.where, ...where]) base = base.where(condition);
    return { limit, sort, after, base };
  }

  /** Filter and default order of a list view; 404 when the caller has no such view. */
  private async viewConditions(
    scope: ObjectScope,
    key: string | undefined,
    sortable: (field: RecordField) => boolean,
  ): Promise<{ where: RawBuilder<boolean>[]; sort: SortSpec | null }> {
    const { userId } = scope.auth;
    if (key === undefined || key === 'all') return { where: [], sort: null };
    if (key === 'mine') return { where: [sql<boolean>`r.owner_id = ${userId}`], sort: null };
    if (key === 'recent') {
      const viewed = sql`(
        select v.viewed_at from recent_records v where v.user_id = ${userId} and v.record_id = r.id
      )`;
      return {
        where: [
          sql<boolean>`r.id in (select v.record_id from recent_records v where v.user_id = ${userId})`,
        ],
        // Not a sort key of the query: only this view's own order.
        sort: { key: 'viewedAt', dir: 'desc', expr: viewed, type: 'timestamptz' },
      };
    }
    const [stored] = z.uuid().safeParse(key).success ? await loadListViews(scope, key) : [];
    if (!stored) throw new AppError(404, 'NOT_FOUND');
    const { view, where } = await resolveListView(scope, stored);
    if (view.status === 'needs_fix') throw new AppError(409, 'LIST_VIEW_NEEDS_FIX');
    if (view.status === 'no_access') throw new AppError(409, 'LIST_VIEW_NO_ACCESS');
    const field = scope.fields.find((f) => f.apiName === view.sort?.field);
    return {
      where: where ? [where] : [],
      sort:
        view.sort && field && sortable(field)
          ? { key: field.apiName, dir: view.sort.dir, ...typedExpr(field) }
          : null,
    };
  }

  async get(objectApiName: string, id: string, locale?: string): Promise<RecordDetail> {
    const scope = await this.scope(objectApiName, 'read', locale);
    const row = await this.findRow(scope, id);
    return (await this.toDetails(scope, [row]))[0]!;
  }

  /**
   * Related lists of a record: one per lookup / master-detail field of
   * another object (or a self lookup) pointing at this object, with the live
   * children count and the newest RELATED_LIST_PREVIEW_SIZE rows. Lists the
   * caller may not see are left out (child object not readable, or the
   * relationship field hidden by field-level security).
   */
  async related(objectApiName: string, id: string, locale?: string): Promise<RelatedListsResponse> {
    const scope = await this.scope(objectApiName, 'read', locale);
    const row = await this.findRow(scope, id);
    const relatedLists: RelatedListsResponse['relatedLists'] = [];
    for (const rel of await this.childRelationships(scope)) {
      const related = await this.relatedScope(scope, rel);
      if (!related) continue;
      const page = await this.listIn(related.scope, { limit: String(RELATED_LIST_PREVIEW_SIZE) }, [
        related.childrenOf(row.id),
      ]);
      relatedLists.push({ ...related.info, totalCount: page.totalCount, records: page.records });
    }
    return { relatedLists };
  }

  /**
   * "View All" of one related list: the children through `childField` of
   * `childObject`, with the paging, sorting, search and filters of the list
   * endpoint. 404 when the caller may not see that related list.
   */
  async relatedList(
    objectApiName: string,
    id: string,
    childObject: string,
    childField: string,
    query: Record<string, unknown>,
  ): Promise<RelatedListPage> {
    const scope = await this.scope(objectApiName, 'read', single(query.locale));
    const row = await this.findRow(scope, id);
    const rel = (await this.childRelationships(scope)).find(
      (r) =>
        r.object.api_name.toLowerCase() === childObject.toLowerCase() &&
        r.fieldApiName.toLowerCase() === childField.toLowerCase(),
    );
    const related = rel ? await this.relatedScope(scope, rel) : null;
    if (!related) throw new AppError(404, 'NOT_FOUND');
    const page = await this.listIn(related.scope, query, [related.childrenOf(row.id)]);
    return { ...page, relatedList: related.info };
  }

  /**
   * What deleting the record would do, for the confirmation dialog: details
   * deleted with it, lookups cleared, and lookups that forbid the delete.
   * Same permission as the delete itself.
   */
  async deletePreview(objectApiName: string, id: string): Promise<RecordDeletePreview> {
    const scope = await this.scope(objectApiName, 'delete', undefined);
    const row = await this.findRow(scope, id);
    // No locks: the preview only reads (the delete locks and checks again).
    const plan = await planDelete(
      scope.trx,
      await collectDeleteSet(scope.trx, scope.object.id, row.id),
    );
    return {
      canDelete: plan.blocking.length === 0,
      cascade: plan.cascade,
      cleared: plan.cleared,
      blocking: plan.blocking,
    };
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
        ...(f.type === 'roll_up_summary' ? { rollUpResultType: f.rollUpResultType ?? null } : {}),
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
        ...(f.systemColumn ? { systemColumn: f.systemColumn } : {}),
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
      trackFieldHistory: object.track_field_history,
      notesAndAttachments: object.notes_and_attachments,
      allowActivities: object.allow_activities,
      ownerFollowsMaster: followsMaster(scope),
      permissions: await this.permissions.objectAccess(
        { id: object.id },
        { trx: scope.trx, auth: scope.auth },
      ),
      fields,
      listColumns: pickListColumns(fields),
    };
  }

  async create(
    objectApiName: string,
    input: RecordWriteInput,
    locale?: string,
  ): Promise<RecordDetail> {
    const scope = await this.scope(objectApiName, 'create', locale, true);
    const errors: FieldError[] = [];
    const values = this.validateInput(scope, withOwner(scope, input, errors), null, errors);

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
    const masterOwner = await this.checkReferences(scope, values, errors);
    const chosenOwner = takeOwner(values);
    if (chosenOwner) await this.checkOwner(scope, chosenOwner, input, errors);
    const ownerId = masterOwner ?? chosenOwner?.id ?? scope.auth.userId;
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
    await initializeNewMasters(
      scope.trx,
      scope.fields.filter((f) => f.type === 'roll_up_summary').map((f) => f.id),
      [saved!.id],
    );
    await recalculateForDetailChanges(scope.trx, scope.object.id, [{ before: null, after: data }]);
    return (await this.toDetails(scope, [await this.findRow(scope, saved!.id)]))[0]!;
  }

  async update(
    objectApiName: string,
    id: string,
    input: RecordWriteInput,
    locale?: string,
  ): Promise<RecordDetail> {
    const scope = await this.scope(objectApiName, 'edit', locale, true);
    // Lock order master → detail (roll-ups), like a delete of the master.
    await lockMastersOfDetail(scope.trx, scope.object.id, id);
    const row = await this.findRow(scope, id, true);
    const errors: FieldError[] = [];
    const values = this.validateInput(scope, withOwner(scope, input, errors, row), row, errors);
    const reparenting: FieldError[] = [];

    for (const [field, value] of values) {
      // Master-detail: a record changes its master only when reparenting is allowed.
      if (
        field.type === 'master_detail' &&
        field.config.allow_reparenting !== true &&
        !isBlank(row.data[field.apiName]) &&
        value !== row.data[field.apiName]
      ) {
        reparenting.push({ path: `data.${field.apiName}`, code: 'RECORD_REPARENTING_NOT_ALLOWED' });
      } else if (this.isRequired(scope, field) && isBlank(value)) {
        errors.push({ path: `data.${field.apiName}`, code: 'FIELD_REQUIRED' });
      }
    }
    // 409: the request is well-formed but conflicts with the relationship's rule.
    if (reparenting.length > 0) {
      throw new AppError(409, 'RECORD_REPARENTING_NOT_ALLOWED', {}, [...reparenting, ...errors]);
    }
    const masterOwner = await this.checkReferences(scope, values, errors);
    const chosenOwner = takeOwner(values);
    if (chosenOwner && chosenOwner.id !== row.owner_id) {
      await this.checkOwner(scope, chosenOwner, input, errors);
    }
    if (errors.length > 0) throw new AppError(400, 'VALIDATION_FAILED', {}, errors);

    const ownerId = masterOwner ?? chosenOwner?.id ?? row.owner_id;

    let name = row.name;
    const data: Record<string, unknown> = { ...row.data };
    for (const [field, value] of values) {
      if (field.isNameField) name = value as string;
      else if (isBlank(value)) delete data[field.apiName];
      else data[field.apiName] = this.toStored(scope, field, value);
    }
    const now = new Date();
    try {
      await scope.trx
        .updateTable('records')
        .set({
          name,
          data: JSON.stringify(data),
          owner_id: ownerId,
          updated_by: scope.auth.userId,
          updated_at: now,
        })
        .where('id', '=', row.id)
        .execute();
    } catch (error) {
      throw duplicateValueError(error, this.uniqueFields(scope)) ?? error;
    }
    if (scope.object.track_field_history) {
      await writeFieldHistory(
        scope.trx,
        { tenantId: scope.auth.tenantId, userId: scope.auth.userId, now },
        scope.fields
          .filter((field) => values.has(field) || field.systemColumn === 'owner_id')
          .map((field) => ({
            recordId: row.id,
            field,
            before: storedValue(row, field),
            after: storedValue({ ...row, name, data, owner_id: ownerId }, field),
          })),
        // Encrypting the same text again gives another ciphertext.
        ({ field, before, after }) =>
          field.type === 'encrypted_text' &&
          this.decrypt(scope, field, before) === this.decrypt(scope, field, after),
      );
    }
    if (ownerId !== row.owner_id) {
      const { tenantId, userId } = scope.auth;
      await syncDetailOwners(scope.trx, { tenantId, userId, now }, [row.id]);
    }
    await recalculateForDetailChanges(scope.trx, scope.object.id, [
      { before: row.data, after: data },
    ]);
    return (await this.toDetails(scope, [await this.findRow(scope, row.id)]))[0]!;
  }

  /**
   * Soft delete, in the request's transaction (all or nothing):
   * 1. the record and its master-detail details (all levels) are locked;
   * 2. a lookup with on_delete = restrict from another live record → 409
   *    RECORD_DELETE_RESTRICTED (details.blocking: objects and counts);
   * 3. lookups with on_delete = clear are cleared;
   * 4. the record and its details are soft deleted with one delete_batch_id.
   * Like Salesforce, deleting details needs no delete permission on the
   * detail objects: the delete permission on this record is enough.
   */
  async remove(objectApiName: string, id: string): Promise<RecordDeleteResult> {
    const scope = await this.scope(objectApiName, 'delete', undefined, true);
    // Lock order master → detail (roll-ups), like a delete of the master.
    await lockMastersOfDetail(scope.trx, scope.object.id, id);
    const row = await this.findRow(scope, id, true);
    const plan = await planDelete(
      scope.trx,
      await lockDeleteSet(scope.trx, scope.object.id, row.id),
    );
    if (plan.blocking.length > 0) {
      throw new AppError(
        409,
        'RECORD_DELETE_RESTRICTED',
        { references: summarizeDeleteImpacts(plan.blocking) },
        [],
        { blocking: plan.blocking },
      );
    }
    const deleteBatchId = await applyDelete(scope.trx, plan, scope.auth);
    await this.recalculateAfterDelete(
      scope.trx,
      plan.records.map((r) => r.id),
    );
    return {
      id: row.id,
      objectApiName: scope.object.api_name,
      name: row.name,
      deleteBatchId,
      deletedCount: plan.records.length,
      cascade: plan.cascade,
      cleared: plan.cleared,
      message:
        plan.cascade.length > 0
          ? translateAll('RECORD_DELETED_WITH_DETAILS', {
              name: row.name,
              details: summarizeDeleteImpacts(plan.cascade),
            })
          : translateAll('RECORD_DELETED', { name: row.name }),
    };
  }

  /**
   * Roll-ups of the masters of every deleted record (the cascade included)
   * that are still live: a master deleted in the same batch is skipped.
   */
  private async recalculateAfterDelete(trx: Trx, ids: string[]): Promise<void> {
    const deleted = await trx
      .selectFrom('records')
      .select(['object_id', 'data'])
      .where('id', 'in', ids)
      .execute();
    const byObject = new Map<string, Record<string, unknown>[]>();
    for (const r of deleted)
      byObject.set(r.object_id, [...(byObject.get(r.object_id) ?? []), r.data]);
    for (const [objectId, rows] of byObject) {
      await recalculateForDetailChanges(
        trx,
        objectId,
        rows.map((data) => ({ before: data, after: null })),
      );
    }
  }

  /**
   * A live record with its scope, for what belongs to a record (history,
   * notes, attachments): same access rules and errors as the record itself.
   * With action 'edit' the record cannot be deleted until the transaction ends.
   */
  async open(
    objectApiName: string,
    id: string,
    action: 'read' | 'edit',
    locale?: string,
  ): Promise<{ scope: ObjectScope; record: RecordRow }> {
    const write = action === 'edit';
    const scope = await this.scope(objectApiName, action, locale, write);
    return { scope, record: await this.findRow(scope, id, write ? 'key share' : false) };
  }

  // --- global search (SearchService) -----------------------------------------------------

  /**
   * Whether the caller (or `user`) may open the object's records: deployment
   * status, read permission, masters.
   */
  async isReadable(
    object: ObjectRow,
    user: Pick<AuthContext, 'profileId' | 'isAdmin'> = this.tenantDb.auth(),
  ): Promise<boolean> {
    const ctx = { trx: this.tenantDb.trx(), auth: user };
    if (object.deployment_status === 'in_development' && !ctx.auth.isAdmin) return false;
    return (
      (await this.permissions.can('read', { id: object.id }, ctx)) &&
      (await this.permissions.masterAccess('read', object.id, ctx))
    );
  }

  /** Scope of an object for reading (403 / 404 as in every endpoint). */
  readScope(object: ObjectRow, locale: string | undefined): Promise<ObjectScope> {
    return this.scopeFor(object, 'read', locale);
  }

  /** API form of rows of the scope's object: only the fields the caller may see. */
  details(scope: ObjectScope, rows: RecordRow[]): Promise<RecordDetail[]> {
    return this.toDetails(scope, rows);
  }

  /** Scope of an object by name for reading; `write` waits for field changes under way. */
  openScope(objectApiName: string, write = false, locale?: string): Promise<ObjectScope> {
    return this.scope(objectApiName, 'read', locale, write);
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
    const found = await findObjectOrNull(this.tenantDb.trx(), objectApiName);
    if (!found) throw new AppError(404, 'NOT_FOUND');
    return this.scopeFor(found, action, locale, write);
  }

  /** scope() of an object already read (e.g. the child object of a related list). */
  private async scopeFor(
    found: ObjectRow,
    action: ObjectAction,
    locale: string | undefined,
    write = false,
  ): Promise<ObjectScope> {
    const trx = this.tenantDb.trx();
    const auth = this.tenantDb.auth();
    const ctx = { trx, auth };
    if (found.deployment_status === 'in_development' && !auth.isAdmin) {
      throw new AppError(404, 'NOT_FOUND');
    }
    await this.permissions.assert(action, { id: found.id }, ctx);
    if (!(await this.permissions.masterAccess(action, found.id, ctx))) {
      throw new AppError(403, 'PERMISSION_DENIED');
    }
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
          return (
            (await this.permissions.can('read', { id: objectId }, ctx)) &&
            (await this.permissions.masterAccess('read', objectId, ctx))
          );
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

  private async findRow(
    scope: ObjectScope,
    id: string,
    lock: boolean | 'key share' = false,
  ): Promise<RecordRow> {
    let query = scope.trx
      .selectFrom('records')
      .selectAll()
      .where('id', '=', id)
      .where('object_id', '=', scope.object.id)
      .where('is_deleted', '=', false);
    if (lock === 'key share') query = query.forKeyShare();
    else if (lock) query = query.forUpdate();
    const row = await query.executeTakeFirst();
    if (!row) throw new AppError(404, 'NOT_FOUND');
    return row;
  }

  // --- relationships --------------------------------------------------------------------

  /**
   * Lookup / master-detail fields pointing at the scope's object (self lookups
   * included): standard objects first, then in creation order (like the tabs).
   */
  private async childRelationships(scope: ObjectScope): Promise<ChildRelationshipRow[]> {
    const fields = await scope.trx
      .selectFrom('field_definitions')
      .select(['id', 'object_id', 'api_name', 'type', 'config', 'sort_order'])
      .where('type', 'in', ['lookup', 'master_detail'])
      .where(sql<string>`config ->> 'related_object_id'`, '=', scope.object.id)
      .execute();
    if (fields.length === 0) return [];
    const objects = await scope.trx
      .selectFrom('object_definitions')
      .selectAll()
      .where('id', 'in', [...new Set(fields.map((f) => f.object_id))])
      .orderBy('is_custom')
      .orderBy('created_at')
      .orderBy('api_name')
      .execute();
    return objects.flatMap((object) =>
      fields
        .filter((f) => f.object_id === object.id)
        .sort((a, b) => a.sort_order - b.sort_order || a.api_name.localeCompare(b.api_name))
        .map((f) => ({
          object,
          fieldId: f.id,
          fieldApiName: f.api_name,
          type: f.type as ChildRelationshipRow['type'],
          config: f.config,
        })),
    );
  }

  /** The child object's scope for a related list; null when the caller may not see the list. */
  private async relatedScope(
    parent: ObjectScope,
    rel: ChildRelationshipRow,
  ): Promise<RelatedScope | null> {
    if (!(await parent.readable(rel.object.id))) return null;
    const scope = await this.scopeFor(rel.object, 'read', parent.locale);
    const field = scope.fields.find((f) => f.id === rel.fieldId);
    if (!field?.visible) return null;
    const ctx = { trx: scope.trx, auth: scope.auth };
    const canCreate =
      (await this.permissions.can('create', { id: rel.object.id }, ctx)) &&
      (await this.permissions.masterAccess('create', rel.object.id, ctx));
    const label = (key: 'related_list_label_ja' | 'related_list_label_en', plural: string) => {
      const value = rel.config[key];
      return typeof value === 'string' && value.trim() ? value : plural;
    };
    return {
      scope,
      info: {
        objectApiName: rel.object.api_name,
        fieldApiName: field.apiName,
        type: rel.type,
        labelJa: label('related_list_label_ja', rel.object.plural_ja),
        labelEn: label('related_list_label_en', rel.object.plural_en),
        columns: pickListColumns(scope.fields.filter((f) => f.visible && f.id !== field.id)),
        canCreate,
      },
      childrenOf: (id) => sql<boolean>`r.data @> ${JSON.stringify({ [field.apiName]: id })}::jsonb`,
    };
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
      let existing: unknown = row ? storedValue(row, field) : undefined;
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

  /**
   * Lookup / master-detail values: a live record of the related object the
   * caller can read. Returns the owner of the record in the primary
   * master-detail field when `values` sets it (the detail's owner), read from
   * the locked row; otherwise null.
   */
  private async checkReferences(
    scope: ObjectScope,
    values: Map<RecordField, unknown>,
    errors: FieldError[],
  ): Promise<string | null> {
    const refs = [...values].filter(
      (e): e is [RecordField, string] => e[0].relatedObjectId !== null && typeof e[1] === 'string',
    );
    if (refs.length === 0) return null;
    const ids = [...new Set(refs.map(([, id]) => id))];
    // FOR KEY SHARE: the referenced records cannot be deleted until this
    // write ends; a delete already under way is waited for, then the
    // reference is refused (is_deleted is checked again on the new version).
    const found = await scope.trx
      .selectFrom('records')
      .select(['id', 'object_id', 'owner_id'])
      .where('id', 'in', ids)
      .where('is_deleted', '=', false)
      .orderBy('id')
      .forKeyShare()
      .execute();
    for (const [field, id] of refs) {
      const ok =
        found.some((r) => r.id === id && r.object_id === field.relatedObjectId) &&
        (await scope.readable(field.relatedObjectId!));
      if (!ok) errors.push({ path: `data.${field.apiName}`, code: 'FIELD_INVALID_REFERENCE' });
    }
    const masterId = refs.find(([field]) => field.isPrimaryMaster)?.[1];
    return found.find((r) => r.id === masterId)?.owner_id ?? null;
  }

  /** A new owner must be an active user of the tenant. */
  private async checkOwner(
    scope: ObjectScope,
    owner: { field: RecordField; id: string | null },
    input: RecordWriteInput,
    errors: FieldError[],
  ): Promise<void> {
    // Reported where the client sent it.
    const path = input.ownerId !== undefined ? 'ownerId' : `data.${owner.field.apiName}`;
    if (owner.id === null) {
      errors.push({ path, code: 'FIELD_REQUIRED' });
      return;
    }
    const user = await scope.trx
      .selectFrom('users')
      .select('id')
      .where('id', '=', owner.id)
      .where('status', '=', 'active')
      .executeTakeFirst();
    if (!user) errors.push({ path, code: 'FIELD_INVALID_REFERENCE' });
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
    const userRef = await loadUserRefs(scope.trx, userIds, scope.locale);

    const formulas = await FormulaValues.prepare(
      scope.trx,
      scope.object,
      visible.filter((f) => f.type === 'formula'),
      scope.locale,
    );
    await formulas?.loadParents(scope.trx, rows);

    // Field-level security of the system fields (OwnerId, CreatedById, …).
    const shows = (column: SystemColumn) => visible.some((f) => f.systemColumn === column);
    const display = { locale: scope.locale, timeZone: scope.timeZone };
    return rows.map((row) => {
      const fields: Record<string, RecordFieldValue> = {};
      for (const f of visible) {
        const stored = storedValue(row, f);
        if (f.systemColumn && f.type === 'lookup') {
          const text = userRefDisplay(userRef(String(stored)), scope.locale);
          fields[f.apiName] = { value: stored, display: text };
        } else if (f.type === 'formula') {
          fields[f.apiName] = formulas?.value(row, f, display) ?? { value: null, display: null };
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
        owner: shows('owner_id') ? userRef(row.owner_id) : null,
        createdBy: shows('created_by') ? userRef(row.created_by) : null,
        createdAt: shows('created_at') ? row.created_at.toISOString() : null,
        updatedBy: shows('updated_by') ? userRef(row.updated_by) : null,
        updatedAt: shows('updated_at') ? row.updated_at.toISOString() : null,
        fields,
      };
    });
  }
}

/** The object is the detail of a master-detail relationship: its records have their master's owner. */
function followsMaster(scope: ObjectScope): boolean {
  return scope.fields.some((f) => f.isPrimaryMaster);
}

/**
 * The request's `data` with `ownerId` as its OwnerId value, so both ways to
 * set the owner follow the same rules (field-level security included).
 * 409 when the record's owner is decided by its master (sending the owner it
 * already has is fine).
 */
function withOwner(
  scope: ObjectScope,
  input: RecordWriteInput,
  errors: FieldError[],
  row?: RecordRow,
): Record<string, unknown> {
  const field = scope.fields.find((f) => f.systemColumn === 'owner_id');
  if (!field) return input.data;
  const key = Object.keys(input.data).find((k) => k.toLowerCase() === field.apiName.toLowerCase());
  if (key === undefined && input.ownerId === undefined) return input.data;
  const { [key ?? field.apiName]: inData, ...others } = input.data;
  if (key !== undefined && input.ownerId !== undefined && inData !== input.ownerId) {
    errors.push({ path: 'ownerId', code: 'FIELD_DUPLICATE' });
  }
  const owner = input.ownerId ?? inData;
  if (followsMaster(scope) && field.visible) {
    if (row && typeof owner === 'string' && owner.toLowerCase() === row.owner_id) return others;
    throw new AppError(409, 'RECORD_OWNER_FOLLOWS_MASTER', {}, [
      { path: `data.${field.apiName}`, code: 'RECORD_OWNER_FOLLOWS_MASTER' },
    ]);
  }
  return { ...others, [field.apiName]: owner };
}

/** Takes the owner out of the values to store in `data` (it is a column); null when not sent. */
function takeOwner(
  values: Map<RecordField, unknown>,
): { field: RecordField; id: string | null } | null {
  for (const [field, value] of values) {
    if (field.systemColumn !== 'owner_id') continue;
    values.delete(field);
    return { field, id: typeof value === 'string' ? value : null };
  }
  return null;
}

function single(value: unknown): string | undefined {
  if (Array.isArray(value)) return typeof value[0] === 'string' ? value[0] : undefined;
  return typeof value === 'string' ? value : undefined;
}
