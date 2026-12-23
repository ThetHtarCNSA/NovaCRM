import { Module } from '@nestjs/common';
import { RollUpRecalcService } from './rollup-recalc.service';

/** Roll-up summary values (Milestone 5-B): the background recalculation (BullMQ). */
@Module({
  providers: [RollUpRecalcService],
  exports: [RollUpRecalcService],
})
export class RollUpsModule {}
