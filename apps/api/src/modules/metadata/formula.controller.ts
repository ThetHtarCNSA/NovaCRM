import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import {
  type FormulaCheckInput,
  type FormulaCheckResponse,
  formulaCheckSchema,
} from '@novacrm/shared';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { AdminOnly } from '../permissions/admin.guard';
import { FormulaService } from './formula.service';

/**
 * POST /metadata/formula/check — used by the New Custom Field wizard.
 * 200 with `{ ok: false, error }` when the formula is wrong (a result, not a
 * bad request); 400 for an invalid body, 404 for an unknown object.
 */
@AdminOnly()
@Controller('metadata/formula')
export class FormulaController {
  constructor(private readonly formula: FormulaService) {}

  @Post('check')
  @HttpCode(200)
  check(
    @Body(new ZodValidationPipe(formulaCheckSchema)) body: FormulaCheckInput,
  ): Promise<FormulaCheckResponse> {
    return this.formula.check(body);
  }
}
