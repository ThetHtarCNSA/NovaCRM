import { Injectable } from '@nestjs/common';
import {
  type FormulaCheckInput,
  type FormulaCheckResponse,
  type FormulaPickerObject,
  formulaTypeOfField,
  relationshipNameOf,
} from '@novacrm/shared';
import { TenantDbService } from '../../database/tenant-db.service';
import { PermissionService } from '../permissions/permission.service';
import { checkObjectFormula, toFormulaFieldMeta } from './formula-metadata';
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
          .map((r) => String(r.config.related_object_id)),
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
        const target = related.find((o) => o.id === r.config.related_object_id);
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
