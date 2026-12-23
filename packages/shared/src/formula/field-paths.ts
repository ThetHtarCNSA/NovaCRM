import type { FormulaErrorCode, FormulaErrorParams } from './errors';
import { parseFormula } from './parser';
import {
  FORMULA_MAX_RELATIONSHIP_DEPTH,
  type FormulaFieldMeta,
  type FormulaSchema,
  referencePath,
  relationshipNameOf,
} from './types';

/**
 * Field references across relationships (`Account__r.Owner__r.Name`):
 * resolving a path to its field, the relationship depth a formula field
 * reaches (through other formula fields too) and circular references between
 * formula fields of one or more objects.
 */

/** A field reference resolved against the metadata. */
export interface ResolvedFieldPath {
  /** Lookup / master-detail fields crossed, from the starting object. */
  relationships: FormulaFieldMeta[];
  /** API name of the object the field belongs to. */
  objectApiName: string;
  field: FormulaFieldMeta;
  /** The reference with the API names as defined: `Account__r.Name`. */
  canonical: string;
}

export interface ResolveFailure {
  error: FormulaErrorCode;
  params: FormulaErrorParams;
}

/** A formula field of some object (the node of the dependency graph). */
export interface FormulaFieldRef {
  objectApiName: string;
  field: FormulaFieldMeta;
}

const THIS_OBJECT = { ja: 'このオブジェクト', en: 'this object' };

export class FieldPathResolver {
  private readonly fieldMaps = new Map<string, Map<string, FormulaFieldMeta> | null>();
  private readonly depths = new Map<string, number>();
  private readonly parsed = new Map<string, string[]>();

  /**
   * @param baseObject API name of the object whose fields are `baseFields`
   *   ('' when unknown: then only same-object references resolve).
   * @param baseFields Fields of the base object; they win over the schema's.
   */
  constructor(
    readonly baseObject: string,
    baseFields: readonly FormulaFieldMeta[],
    private readonly schema?: FormulaSchema,
  ) {
    this.fieldMaps.set(baseObject.toLowerCase(), toMap(baseFields));
  }

  /** Fields of an object by lower-case API name, or null when unknown. */
  fieldsOf(objectApiName: string): Map<string, FormulaFieldMeta> | null {
    const key = objectApiName.toLowerCase();
    if (!this.fieldMaps.has(key)) {
      const fields = this.schema?.fieldsOf(objectApiName);
      this.fieldMaps.set(key, fields ? toMap(fields) : null);
    }
    return this.fieldMaps.get(key)!;
  }

  /** Resolves `reference` (as written) starting from `objectApiName`. */
  resolve(objectApiName: string, reference: string): ResolvedFieldPath | ResolveFailure {
    const parts = referencePath(reference);
    if (parts.length - 1 > FORMULA_MAX_RELATIONSHIP_DEPTH) {
      return {
        error: 'FORMULA_RELATIONSHIP_TOO_DEEP',
        params: { name: reference, max: FORMULA_MAX_RELATIONSHIP_DEPTH },
      };
    }
    let object = objectApiName;
    let fields = this.fieldsOf(object);
    const relationships: FormulaFieldMeta[] = [];
    const canonical: string[] = [];
    for (const part of parts.slice(0, -1)) {
      const key = part.toLowerCase();
      const all = fields ? [...fields.values()] : [];
      const rel = all.find((f) => relationshipNameOf(f)?.toLowerCase() === key);
      if (!rel) {
        const asField = fields?.get(key);
        const expected = asField ? relationshipNameOf(asField) : null;
        if (expected && expected.toLowerCase() !== key) {
          return {
            error: 'FORMULA_RELATIONSHIP_NAME_REQUIRED',
            params: { name: part, expected },
          };
        }
        return {
          error: 'FORMULA_UNKNOWN_RELATIONSHIP',
          params: { name: part, object: object === '' ? THIS_OBJECT : object },
        };
      }
      const next = rel.relatedObject ? this.fieldsOf(rel.relatedObject) : null;
      if (!next) {
        return {
          error: 'FORMULA_UNKNOWN_RELATIONSHIP',
          params: { name: part, object: object === '' ? THIS_OBJECT : object },
        };
      }
      relationships.push(rel);
      canonical.push(relationshipNameOf(rel)!);
      object = rel.relatedObject!;
      fields = next;
    }
    const field = fields?.get(parts.at(-1)!.toLowerCase());
    if (!field) return { error: 'FORMULA_UNKNOWN_FIELD', params: { name: reference } };
    canonical.push(field.apiName);
    return { relationships, objectApiName: object, field, canonical: canonical.join('.') };
  }

  /** Field references of a formula field's formula (empty when it does not parse). */
  private referencesOf(objectApiName: string, field: FormulaFieldMeta): string[] {
    const key = fieldKey(objectApiName, field.apiName);
    let refs = this.parsed.get(key);
    if (!refs) {
      const result = parseFormula(field.formula ?? '');
      refs = result.ok ? result.references : [];
      this.parsed.set(key, refs);
    }
    return refs;
  }

  /** The formula fields a formula field uses directly (resolvable references only). */
  dependencies(objectApiName: string, field: FormulaFieldMeta): FormulaFieldRef[] {
    const out: FormulaFieldRef[] = [];
    for (const ref of this.referencesOf(objectApiName, field)) {
      const resolved = this.resolve(objectApiName, ref);
      if ('error' in resolved || resolved.field.type !== 'formula') continue;
      out.push({ objectApiName: resolved.objectApiName, field: resolved.field });
    }
    return out;
  }

  /**
   * Deepest relationship level a formula field reaches, through the formula
   * fields it uses too (0 = same record only). Cycles (old data) count once.
   */
  formulaDepth(
    objectApiName: string,
    field: FormulaFieldMeta,
    visiting = new Set<string>(),
  ): number {
    const key = fieldKey(objectApiName, field.apiName);
    const known = this.depths.get(key);
    if (known !== undefined) return known;
    if (visiting.has(key)) return 0;
    visiting.add(key);
    let depth = 0;
    for (const ref of this.referencesOf(objectApiName, field)) {
      const resolved = this.resolve(objectApiName, ref);
      if ('error' in resolved) continue;
      const nested =
        resolved.field.type === 'formula'
          ? this.formulaDepth(resolved.objectApiName, resolved.field, visiting)
          : 0;
      depth = Math.max(depth, resolved.relationships.length + nested);
    }
    visiting.delete(key);
    this.depths.set(key, depth);
    return depth;
  }

  /**
   * The chain of formula fields from `from` back to the field `target`
   * (`targetObject`.`targetField`), both ends included, or null when `from`
   * does not lead to it. `target`'s own formula is never followed (the
   * caller is replacing it).
   */
  findPath(
    from: FormulaFieldRef,
    targetObject: string,
    targetField: string,
  ): FormulaFieldRef[] | null {
    const goal = fieldKey(targetObject, targetField);
    const visited = new Set<string>();
    const walk = (node: FormulaFieldRef, path: FormulaFieldRef[]): FormulaFieldRef[] | null => {
      const key = fieldKey(node.objectApiName, node.field.apiName);
      if (key === goal) return [...path, node];
      if (visited.has(key)) return null;
      visited.add(key);
      for (const next of this.dependencies(node.objectApiName, node.field)) {
        const found = walk(next, [...path, node]);
        if (found) return found;
      }
      return null;
    };
    return walk(from, []);
  }

  /** How a field is named in messages: its API name on the base object, else `Object.Field`. */
  displayName(objectApiName: string, fieldApiName: string): string {
    return objectApiName.toLowerCase() === this.baseObject.toLowerCase()
      ? fieldApiName
      : `${objectApiName}.${fieldApiName}`;
  }
}

export function fieldKey(objectApiName: string, fieldApiName: string): string {
  return `${objectApiName.toLowerCase()}.${fieldApiName.toLowerCase()}`;
}

function toMap(fields: readonly FormulaFieldMeta[]): Map<string, FormulaFieldMeta> {
  return new Map(fields.map((f) => [f.apiName.toLowerCase(), f]));
}
