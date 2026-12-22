import { Injectable } from '@nestjs/common';
import type { FormulaCheckInput, FormulaCheckResponse } from '@novacrm/shared';
import { TenantDbService } from '../../database/tenant-db.service';
import { PermissionService } from '../permissions/permission.service';
import { checkObjectFormula } from './formula-metadata';
import { findObject } from './metadata-rows';

/** "Check Syntax" for formula fields: the same check field create / PATCH run. */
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
}
