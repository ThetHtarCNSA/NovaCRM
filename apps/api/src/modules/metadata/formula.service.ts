import { Injectable } from '@nestjs/common';
import {
  type FormulaCheckInput,
  type FormulaCheckResponse,
  type FormulaPickerObject,
  formulaTypeOfField,
  relationshipNameOf,
  USER_FORMULA_FIELDS,
  USER_OBJECT,
} from '@novacrm/shared';
import { TenantDbService } from '../../database/tenant-db.service';
import { PermissionService } from '../permissions/permission.service';
import {
  checkObjectFormula,
  relatedObjectIdOf,
  toFormulaFieldMeta,
  USER_OBJECT_ID,
} from './formula-metadata';
import { findObject } from './metadata-rows';

/** "Check Syntax" for formula fields (the same check field create / PATCH run) and the Insert Field picker. */
@Injectable()
export class FormulaService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly permissions: PermissionService,
  ) {}

  async check(input: FormulaCheckInput): Promise<FormulaCheckResponse> {
    this.permissions.assertCanCustomize();
    const trx = this.tenantDb.trx();
    const object = await findObject(trx, input.objectApiName);
    const result = await checkObjectFormula(trx, object, input);
    if (!result.ok) return { ok: false, error: result.error };
    return { ok: true, references: result.references, resultType: result.resultType };
  }

  /**
   * Fields of an object for the Insert Field picker: every field, whether
   * formulas can use it, and for lookups / master-details the relationship
   * name and parent object to step into (`Account__r.`).
   */
  async fields(objectApiName: string): Promise<FormulaPickerObject> {
    this.permissions.assertCanCustomize();
    // Owner., CreatedBy., LastModifiedBy.: the virtual User object.
    if (objectApiName.toLowerCase() === USER_OBJECT.apiName.toLowerCase()) {
      return {
        ...USER_OBJECT,
        fields: USER_FORMULA_FIELDS.map((f) => ({
          ...f,
          usable: true,
          relationshipName: null,
          relatedObject: null,
        })),
      };
    }
    const trx = this.tenantDb.trx();
    const object = await findObject(trx, objectApiName);
    const rows = await trx
      .selectFrom('field_definitions')
      .selectAll()
      .where('object_id', '=', object.id)
      .orderBy('sort_order')
      .orderBy('api_name')
      .execute();
    const relatedIds = [
      ...new Set(
        rows
          .filter((r) => r.type === 'lookup' || r.type === 'master_detail')
          .map((r) => relatedObjectIdOf(r.config))
          .filter((id) => id !== USER_OBJECT_ID),
      ),
    ];
    const related = relatedIds.length
      ? await trx
          .selectFrom('object_definitions')
          .select(['id', 'api_name', 'label_ja', 'label_en'])
          .where('id', 'in', relatedIds)
          .execute()
      : [];
    return {
      apiName: object.api_name,
      labelJa: object.label_ja,
      labelEn: object.label_en,
      fields: rows.map((r) => {
        const meta = toFormulaFieldMeta(r);
        const target =
          relatedObjectIdOf(r.config) === USER_OBJECT_ID
            ? {
                api_name: USER_OBJECT.apiName,
                label_ja: USER_OBJECT.labelJa,
                label_en: USER_OBJECT.labelEn,
              }
            : related.find((o) => o.id === r.config.related_object_id);
        return {
          apiName: r.api_name,
          labelJa: r.label_ja,
          labelEn: r.label_en,
          type: r.type,
          usable: formulaTypeOfField(meta) !== null,
          relationshipName: target ? relationshipNameOf(meta) : null,
          relatedObject: target
            ? { apiName: target.api_name, labelJa: target.label_ja, labelEn: target.label_en }
            : null,
        };
      }),
    };
  }
}
