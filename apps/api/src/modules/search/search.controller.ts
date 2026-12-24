import { Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import type { RecentRecordsResponse, SearchResponse, SearchSuggestResponse } from '@novacrm/shared';
import { IdParamPipe } from '../../common/id-param.pipe';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { RecentRecordsService } from './recent-records.service';
import {
  type SearchQuery,
  searchQuerySchema,
  SearchService,
  type SuggestQuery,
  suggestQuerySchema,
} from './search.service';

/**
 * Global search. `?locale=ja|en` chooses the language of display values
 * (default: the user's language). 422 SEARCH_TOO_BROAD when it takes too long.
 */
@Controller('search')
export class SearchController {
  constructor(
    private readonly search: SearchService,
    private readonly recent: RecentRecordsService,
  ) {}

  /** One section per object with hits; with `object`, a page of that object (`cursor`). */
  @Get()
  results(
    @Query(new ZodValidationPipe(searchQuerySchema)) query: SearchQuery,
  ): Promise<SearchResponse> {
    return this.search.results(query);
  }

  /** The best few hits, for the dropdown of the header search box. */
  @Get('suggest')
  suggest(
    @Query(new ZodValidationPipe(suggestQuerySchema)) query: SuggestQuery,
  ): Promise<SearchSuggestResponse> {
    return this.search.suggest(query);
  }

  /** 最近使ったデータ: the caller's last viewed records. */
  @Get('recent')
  recentRecords(): Promise<RecentRecordsResponse> {
    return this.recent.list();
  }
}

@Controller('records/:objectApiName/:id/viewed')
export class RecordViewedController {
  constructor(private readonly recent: RecentRecordsService) {}

  /** The caller opened the record's page (reading it through the API does not count). */
  @Post()
  @HttpCode(204)
  viewed(
    @Param('objectApiName') objectApiName: string,
    @Param('id', IdParamPipe) id: string,
  ): Promise<void> {
    return this.recent.viewed(objectApiName, id);
  }
}
