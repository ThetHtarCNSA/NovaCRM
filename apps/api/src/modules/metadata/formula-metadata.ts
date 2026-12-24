import {
  type CheckFormulaResult,
  checkFormula,
  FieldPathResolver,
  FORMULA_MAX_RELATIONSHIP_DEPTH,
  FORMULA_SYNTAX_ERROR_CODES,
  type FormulaError,
  type FormulaFieldMeta,
  type FormulaReturnType,
  type FormulaSchema,
  parseFormula,
  referencePath,
  relationshipNameOf,
  USER_FORMULA_FIELDS,
  USER_OBJECT,
} from '@novacrm/shared';
import { sql, type Transaction } from 'kysely';
import type { FieldError } from '../../common/app-error';
import type { Database } from '../../database/database';
import type { FieldRow, ObjectRow } from './metadata-rows';

type Trx = Transaction<Database>;

/** Stands for the id of the virtual User object (system lookups: OwnerId, CreatedById, …). */
export const USER_OBJECT_ID = 'user-object';

/** id of the object a lookup / master-detail field points at (USER_OBJECT_ID for system lookups). */
export function relatedObjectIdOf(config: Record<string, unknown>): string {
  return config.related_object === USER_OBJECT.apiName
    ? USER_OBJECT_ID
    : String(config.related_object_id);
}

/** What the formula engine needs to know about a field row. */
export function toFormulaFieldMeta(
  f: Pick<FieldRow, 'id' | 'api_name' | 'type' | 'decimal_places' | 'config'>,
  objectApiNameById?: ReadonlyMap<string, string>,
): FormulaFieldMeta {
  const meta: FormulaFieldMeta = {
    id: f.id,
    apiName: f.api_name,
    type: f.type,
    decimalPlaces: f.decimal_places,
  };
  if (f.type === 'formula') {
    meta.formula = String(f.config.formula ?? '');
    meta.returnType = f.config.return_type as FormulaReturnType;
    meta.blankHandling = f.config.blank_handling === 'blank' ? 'blank' : 'zero';
  }
  if (f.type === 'lookup' || f.type === 'master_detail') {
    const related = objectApiNameById?.get(relatedObjectIdOf(f.config));
    if (related) meta.relatedObject = related;
  }
  return meta;
}

type SchemaFieldRow = Pick<
  FieldRow,
  'id' | 'object_id' | 'api_name' | 'type' | 'decimal_places' | 'config'
>;

interface LoadedObject {
  id: string;
  apiName: string;
  fields: SchemaFieldRow[];
}

/**
 * Field metadata of an object and of the objects its formulas reach through
 * relationships (`Account__r.Owner__r.Name`), loaded in the request's
 * transaction (RLS: only the tenant's metadata).
 *
 * Only what the formulas use is loaded: the references are followed in
 * rounds (one query per round for every object still missing), through the
 * formula fields they reach too, at most FORMULA_MAX_RELATIONSHIP_DEPTH + 1
 * levels deep (one more than allowed, so the type checker can report it).
 */
export class LoadedFormulaSchema implements FormulaSchema {
  private readonly byId = new Map<string, LoadedObject>();
  private readonly byName = new Map<string, LoadedObject>();
  private readonly metas = new Map<string, FormulaFieldMeta[]>();
  private resolverCache: FieldPathResolver | undefined;

  private constructor(readonly object: ObjectRow) {
    // The virtual User object: only the fields formulas may read, never loaded.
    const user: LoadedObject = {
      id: USER_OBJECT_ID,
      apiName: USER_OBJECT.apiName,
      fields: USER_FORMULA_FIELDS.map((f) => ({
        // No field_definitions row: '' is ignored by the FIELD_IN_USE checks.
        id: '',
        object_id: USER_OBJECT_ID,
        api_name: f.apiName,
        type: f.type,
        decimal_places: null,
        config: {},
      })),
    };
    this.byId.set(user.id, user);
    this.byName.set(user.apiName.toLowerCase(), user);
  }

  /**
   * @param formulas Formula texts on `object` to follow; default: every
   *   formula field of the object.
   */
  static async load(
    trx: Trx,
    object: ObjectRow,
    formulas?: readonly string[],
  ): Promise<LoadedFormulaSchema> {
    const schema = new LoadedFormulaSchema(object);
    await schema.loadObjects(trx, [object.id]);
    const base = schema.byId.get(object.id)!;
    const texts =
      formulas ??
      base.fields.filter((f) => f.type === 'formula').map((f) => String(f.config.formula ?? ''));

    // Tasks: resolve `reference` starting from `objectId`, `depth` levels below the object.
    type Task = { objectId: string; reference: string; depth: number };
    const seen = new Set<string>();
    let tasks: Task[] = [];
    const addFormula = (objectId: string, formula: string, depth: number) => {
      const parsed = parseFormula(formula);
      if (!parsed.ok) return;
      for (const reference of parsed.references) {
        const key = `${objectId}|${reference.toLowerCase()}|${depth}`;
        if (seen.has(key)) continue;
        seen.add(key);
        tasks.push({ objectId, reference, depth });
      }
    };
    for (const text of texts) addFormula(object.id, text, 0);

    const maxDepth = FORMULA_MAX_RELATIONSHIP_DEPTH + 1;
    for (let round = 0; tasks.length > 0 && round <= maxDepth * 4; round += 1) {
      const missing = new Set<string>();
      const waiting: Task[] = [];
      const current = tasks;
      tasks = [];
      for (const task of current) {
        const walked = schema.walk(task.objectId, task.reference, maxDepth - task.depth);
        if (walked.kind === 'missing') {
          missing.add(walked.objectId);
          waiting.push(task);
        } else if (walked.kind === 'field' && walked.field.type === 'formula') {
          const depth = task.depth + walked.levels;
          if (depth <= maxDepth) {
            addFormula(walked.field.object_id, String(walked.field.config.formula ?? ''), depth);
          }
        }
      }
      if (missing.size === 0 && tasks.length === 0) break;
      if (missing.size > 0) await schema.loadObjects(trx, [...missing]);
      tasks.push(...waiting);
    }
    return schema;
  }

  /** Loads the fields (and API names) of objects, one query. */
  private async loadObjects(trx: Trx, ids: string[]): Promise<void> {
    const wanted = ids.filter((id) => !this.byId.has(id));
    if (wanted.length === 0) return;
    const objects = await trx
      .selectFrom('object_definitions')
      .select(['id', 'api_name'])
      .where('id', 'in', wanted)
      .execute();
    const fields = await trx
      .selectFrom('field_definitions')
      .select(['id', 'object_id', 'api_name', 'type', 'decimal_places', 'config'])
      .where('object_id', 'in', wanted)
      .orderBy('sort_order')
      .orderBy('api_name')
      .execute();
    for (const o of objects) {
      const loaded: LoadedObject = {
        id: o.id,
        apiName: o.api_name,
        fields: fields.filter((f) => f.object_id === o.id),
      };
      this.byId.set(o.id, loaded);
      this.byName.set(o.api_name.toLowerCase(), loaded);
    }
    // Ids that are not objects (deleted meanwhile) are remembered as empty.
    for (const id of wanted) {
      if (!this.byId.has(id)) this.byId.set(id, { id, apiName: '', fields: [] });
    }
    this.metas.clear();
    this.resolverCache = undefined;
  }

  /** Follows a reference as far as the loaded metadata allows. */
  private walk(
    objectId: string,
    reference: string,
    levelsLeft: number,
  ):
    | { kind: 'missing'; objectId: string }
    | { kind: 'field'; field: SchemaFieldRow; levels: number }
    | { kind: 'none' } {
    const parts = referencePath(reference);
    if (parts.length - 1 > levelsLeft) return { kind: 'none' };
    let current = this.byId.get(objectId);
    for (const part of parts.slice(0, -1)) {
      if (!current) return { kind: 'none' };
      const rel = current.fields.find(
        (f) =>
          relationshipNameOf({ apiName: f.api_name, type: f.type })?.toLowerCase() ===
          part.toLowerCase(),
      );
      if (!rel) return { kind: 'none' };
      const target = relatedObjectIdOf(rel.config);
      const next = this.byId.get(target);
      if (!next) return { kind: 'missing', objectId: target };
      current = next;
    }
    const field = current?.fields.find(
      (f) => f.api_name.toLowerCase() === parts.at(-1)!.toLowerCase(),
    );
    return field ? { kind: 'field', field, levels: parts.length - 1 } : { kind: 'none' };
  }

  private apiNames(): Map<string, string> {
    return new Map([...this.byId.values()].map((o) => [o.id, o.apiName]));
  }

  fieldsOf(objectApiName: string): readonly FormulaFieldMeta[] | undefined {
    const object = this.byName.get(objectApiName.toLowerCase());
    if (!object) return undefined;
    let metas = this.metas.get(object.id);
    if (!metas) {
      const names = this.apiNames();
      metas = object.fields.map((f) => toFormulaFieldMeta(f, names));
      this.metas.set(object.id, metas);
    }
    return metas;
  }

  /** Fields of the schema's own object. */
  get fields(): readonly FormulaFieldMeta[] {
    return this.fieldsOf(this.object.api_name)!;
  }

  /** id of a loaded object by API name. */
  objectId(objectApiName: string): string | undefined {
    return this.byName.get(objectApiName.toLowerCase())?.id;
  }

  /** A resolver over this schema, starting at the schema's object (shared by the checks). */
  get resolver(): FieldPathResolver {
    this.resolverCache ??= new FieldPathResolver(this.object.api_name, this.fields, this);
    return this.resolverCache;
  }
}

/**
 * Full check (syntax, field references across relationships, types, return
 * type, relationship depth, circular references) of a formula for a field of
 * `object`.
 */
export async function checkObjectFormula(
  trx: Trx,
  object: ObjectRow,
  input: { formula: string; returnType: FormulaReturnType; fieldApiName?: string },
): Promise<CheckFormulaResult> {
  const schema = await LoadedFormulaSchema.load(trx, object, [input.formula]);
  return checkFormula(input.formula, {
    fields: schema.fields,
    objectApiName: object.api_name,
    schema,
    returnType: input.returnType,
    selfApiName: input.fieldApiName,
  });
}

/**
 * The field error (400 VALIDATION_FAILED) for a formula error: one of
 * FIELD_FORMULA_SYNTAX / _UNKNOWN_FIELD / _CIRCULAR / _TYPE, with the
 * engine's precise message ("3文字目: …") in both languages.
 */
export function formulaFieldError(error: FormulaError, path = 'settings.formula'): FieldError {
  let code: FieldError['code'];
  if (FORMULA_SYNTAX_ERROR_CODES.includes(error.code)) code = 'FIELD_FORMULA_SYNTAX';
  else if (
    error.code === 'FORMULA_UNKNOWN_FIELD' ||
    error.code === 'FORMULA_UNKNOWN_RELATIONSHIP' ||
    error.code === 'FORMULA_RELATIONSHIP_NAME_REQUIRED'
  ) {
    code = 'FIELD_FORMULA_UNKNOWN_FIELD';
  } else if (error.code === 'FORMULA_CIRCULAR_REFERENCE') code = 'FIELD_FORMULA_CIRCULAR';
  else code = 'FIELD_FORMULA_TYPE';
  return { path, code, params: { position: error.position + 1 }, message: error.message };
}

/** A formula field that reads fields of other records (`Account__r.Name`). */
export interface CrossObjectFormula {
  object: ObjectRow;
  field: FieldRow;
  /** Fields its references go through or end at (lookups crossed + the fields read). */
  fieldIds: Set<string>;
  /** Objects its references go into (not its own object). */
  objectIds: Set<string>;
}

/**
 * Every formula field of the tenant with a cross-object reference, with the
 * fields and objects those references use (for 409 FIELD_IN_USE /
 * OBJECT_IN_USE). Runs in the request's transaction (RLS).
 */
export async function crossObjectFormulas(trx: Trx): Promise<CrossObjectFormula[]> {
  const rows = await trx
    .selectFrom('field_definitions')
    .selectAll()
    .where('type', '=', 'formula')
    // Cheap pre-filter: a path needs a dot (string literals may have one too).
    .where(sql<boolean>`strpos(config ->> 'formula', '.') > 0`)
    .orderBy('api_name')
    .execute();
  const out: CrossObjectFormula[] = [];
  const objectIds = [...new Set(rows.map((r) => r.object_id))];
  if (objectIds.length === 0) return out;
  const objects = await trx
    .selectFrom('object_definitions')
    .selectAll()
    .where('id', 'in', objectIds)
    .execute();
  for (const object of objects) {
    const fields = rows.filter((r) => r.object_id === object.id);
    const formulas = fields.map((f) => String(f.config.formula ?? ''));
    const schema = await LoadedFormulaSchema.load(trx, object, formulas);
    for (const field of fields) {
      const parsed = parseFormula(String(field.config.formula ?? ''));
      if (!parsed.ok) continue;
      const usedFields = new Set<string>();
      const usedObjects = new Set<string>();
      for (const reference of parsed.references) {
        const resolved = schema.resolver.resolve(object.api_name, reference);
        if ('error' in resolved || resolved.relationships.length === 0) continue;
        for (const rel of resolved.relationships) {
          if (rel.id) usedFields.add(rel.id);
          const target = rel.relatedObject ? schema.objectId(rel.relatedObject) : undefined;
          if (target && target !== object.id) usedObjects.add(target);
        }
        if (resolved.field.id) usedFields.add(resolved.field.id);
      }
      if (usedFields.size > 0) {
        out.push({ object, field, fieldIds: usedFields, objectIds: usedObjects });
      }
    }
  }
  return out;
}
