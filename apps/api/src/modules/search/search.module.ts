import { Module } from '@nestjs/common';
import { RecordsModule } from '../records/records.module';
import { RecentRecordsService } from './recent-records.service';
import { RecordViewedController, SearchController } from './search.controller';
import { SearchService } from './search.service';

/** Global search and recently viewed records (Milestone 6-C). */
@Module({
  imports: [RecordsModule],
  controllers: [SearchController, RecordViewedController],
  providers: [SearchService, RecentRecordsService],
})
export class SearchModule {}
