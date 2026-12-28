import { type ColumnType, type Generated, Kysely, PostgresDialect } from 'kysely';
import type {
  BuiltInListView,
  DashboardComponentType,
  FieldTypeKey,
  FilterOperator,
  ListViewDisplay,
  LocalizedText,
  NavCustomLabel,
  NavItemType,
  ReportChartType,
  ReportDateUnit,
  ReportFolder,
  ReportFormat,
  ReportJoin,
  ReportSource,
  ReportSummaryFunction,
  RollUpRecalcStatus,
  SystemColumn,
  TaskPriority,
  TaskStatus,
} from '@novacrm/shared';
import { Pool } from 'pg';

/**
 * Kysely database schema. Tables are added here as migrations create them.
 * Dynamic record fields live in `records.data` (jsonb, keyed by field api_name).
 */

/** created_at / updated_at: set by the database (default + trigger). */
type Timestamp = ColumnType<Date, never, never>;

interface TenantScoped {
  id: Generated<string>;
  tenant_id: string;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface TenantsTable {
  id: Generated<string>;
  name: string;
  slug: string;
  status: Generated<'active' | 'suspended'>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface ProfilesTable extends TenantScoped {
  api_name: string;
  label_ja: string;
  label_en: string;
  description: string | null;
  is_admin: Generated<boolean>;
  is_system: Generated<boolean>;
  /** May read Text (Encrypted) values in clear; others see them masked. */
  view_encrypted_data: Generated<boolean>;
  /** 「活動の編集」: may create and change ToDos and events. */
  edit_activities: Generated<boolean>;
  /** 「データのエクスポート」: may export lists and reports as CSV. */
  export_data: Generated<boolean>;
}

export interface RolesTable extends TenantScoped {
  api_name: string;
  label_ja: string;
  label_en: string;
  parent_role_id: string | null;
}

export type UserStatus = 'active' | 'inactive' | 'locked';

export interface UsersTable extends TenantScoped {
  email: string;
  last_name: string;
  first_name: string | null;
  profile_id: string;
  role_id: string | null;
  password_hash: string | null;
  status: Generated<UserStatus>;
  failed_login_count: Generated<number>;
  /** Temporary lock after too many failed logins (null = not locked). */
  locked_until: Date | null;
  last_login_at: Date | null;
  locale: Generated<'ja' | 'en'>;
  time_zone: Generated<string>;
}

export interface ObjectDefinitionsTable extends TenantScoped {
  api_name: string;
  label_ja: string;
  label_en: string;
  plural_ja: string;
  plural_en: string;
  description: string | null;
  is_custom: Generated<boolean>;
  record_name_label_ja: Generated<string>;
  record_name_label_en: Generated<string>;
  record_name_type: Generated<'text' | 'auto_number'>;
  auto_number_format: string | null;
  auto_number_next: Generated<string>; // bigint: pg returns it as a string
  allow_reports: Generated<boolean>;
  allow_activities: Generated<boolean>;
  track_field_history: Generated<boolean>;
  allow_chatter: Generated<boolean>;
  allow_sharing: Generated<boolean>;
  allow_bulk_api: Generated<boolean>;
  allow_streaming_api: Generated<boolean>;
  deployment_status: Generated<'in_development' | 'deployed'>;
  allow_search: Generated<boolean>;
  notes_and_attachments: Generated<boolean>;
  has_tab: Generated<boolean>;
  help_type: Generated<'standard' | 'url'>;
  help_url: string | null;
  color: string | null;
}

export interface FieldDefinitionsTable extends TenantScoped {
  object_id: string;
  api_name: string;
  label_ja: string;
  label_en: string;
  type: FieldTypeKey;
  is_custom: Generated<boolean>;
  /** The record-name field (maps to records.name); cannot be deleted or removed from layouts. */
  is_name_field: Generated<boolean>;
  /** System fields only: the `records` column that holds the value (migration 0014). */
  system_column: ColumnType<SystemColumn | null, SystemColumn | null | undefined, never>;
  required: Generated<boolean>;
  unique: Generated<boolean>;
  case_sensitive: Generated<boolean>;
  external_id: Generated<boolean>;
  default_value: string | null;
  length: number | null;
  decimal_places: number | null;
  visible_lines: number | null;
  description: string | null;
  help_text: string | null;
  track_history: Generated<boolean>;
  sort_order: Generated<number>;
  in_layout: Generated<boolean>;
  /** Type-specific settings (see splitFieldSettings in @novacrm/shared). */
  config: ColumnType<Record<string, unknown>, string | undefined, string>;
  /** Next number of a custom auto_number field (bigint: pg returns a string). */
  auto_number_next: ColumnType<string | null, string | null | undefined, string | null>;
  /** Roll-up summary only: state of the background recalculation (migration 0011). */
  recalc_status: ColumnType<
    RollUpRecalcStatus | null,
    RollUpRecalcStatus | null | undefined,
    RollUpRecalcStatus | null
  >;
  /** Incremented by each recalculation request; jobs of an older generation stop. */
  recalc_generation: Generated<number>;
  recalc_error: string | null;
  recalc_finished_at: ColumnType<Date | null, Date | string | null | undefined, Date | null>;
}

/**
 * One record of any object. Field values are in `data` keyed by field
 * api_name; the record-name field is the `name` column. created_at /
 * updated_at default to now(); RecordsService sets updated_at on changes
 * (there is no trigger, see migration 0008).
 */
export interface RecordsTable {
  id: Generated<string>;
  tenant_id: string;
  object_id: string;
  name: string;
  owner_id: string;
  data: ColumnType<Record<string, unknown>, string | undefined, string>;
  created_by: string;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_by: string;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
  is_deleted: Generated<boolean>;
  /** Set together with is_deleted (check constraint records_deleted_state). */
  deleted_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  deleted_by: ColumnType<string | null, string | null | undefined, string | null>;
  /** Shared by the records one delete request removed (the record and its details). */
  delete_batch_id: ColumnType<string | null, string | null | undefined, string | null>;
}

export interface PicklistValuesTable extends TenantScoped {
  field_id: string;
  /** Stored in records; labels are display-only. */
  api_name: string;
  label_ja: string;
  label_en: string;
  sort_order: Generated<number>;
  is_default: Generated<boolean>;
  is_active: Generated<boolean>;
}

export interface PageLayoutsTable extends TenantScoped {
  object_id: string;
  api_name: string;
  label_ja: string;
  label_en: string;
  is_default: Generated<boolean>;
}

export interface PageLayoutItemsTable extends TenantScoped {
  object_id: string;
  layout_id: string;
  field_id: string;
  sort_order: Generated<number>;
}

export interface ObjectPermissionsTable extends TenantScoped {
  profile_id: string;
  object_id: string;
  can_read: Generated<boolean>;
  can_create: Generated<boolean>;
  can_edit: Generated<boolean>;
  can_delete: Generated<boolean>;
}

export interface FieldPermissionsTable extends TenantScoped {
  profile_id: string;
  field_id: string;
  visible: Generated<boolean>;
  read_only: Generated<boolean>;
}

export interface SessionsTable extends TenantScoped {
  user_id: string;
  /** SHA-256 of the session token (32 bytes). */
  token_hash: Buffer;
  expires_at: Date;
  last_seen_at: Date | null;
  ip_address: string | null;
  user_agent: string | null;
}

/**
 * Field history (migration 0012). Append-only for the app role; rows go away
 * only with their record or field (cascade).
 */
export interface RecordHistoryTable {
  id: Generated<string>;
  tenant_id: string;
  record_id: string;
  /** Order of the rows (bigint identity: pg returns a string). */
  seq: Generated<string>;
  event: 'created' | 'updated';
  /** null exactly on the created row. */
  field_id: string | null;
  /** Stored value (as in records.data); null = blank, or not recorded for this type. */
  old_value: ColumnType<unknown, string | null, never>;
  new_value: ColumnType<unknown, string | null, never>;
  /** Display values at the time of the change, in both languages. */
  old_display: ColumnType<LocalizedText | null, string | null, never>;
  new_display: ColumnType<LocalizedText | null, string | null, never>;
  changed_by: string;
  changed_at: ColumnType<Date, Date | string | undefined, never>;
}

export interface NotesTable {
  id: Generated<string>;
  tenant_id: string;
  record_id: string;
  title: string;
  body: string;
  created_by: string;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_by: string;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export interface AttachmentsTable {
  id: Generated<string>;
  tenant_id: string;
  record_id: string;
  file_name: string;
  /** Detected from the content by the server. */
  content_type: string;
  size_bytes: number;
  /** Key of the content in StorageService. */
  storage_key: string;
  created_by: string;
  created_at: ColumnType<Date, Date | string | undefined, never>;
}

/**
 * ToDos and events (migration 0016); the columns of the other kind are null.
 * `date` columns: select them as text (activity-query.ts), pg would build a
 * Date in the server's time zone.
 */
export interface ActivitiesTable {
  id: Generated<string>;
  tenant_id: string;
  kind: ColumnType<'task' | 'event', 'task' | 'event', never>;
  subject: string;
  description: string;
  /** 関連先: any record. */
  related_id: string | null;
  /** 名前: a Contact or Lead. */
  who_id: string | null;
  assignee_id: string;
  due_date: ColumnType<never, string | null | undefined, string | null>;
  status: TaskStatus | null;
  priority: TaskPriority | null;
  completed_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
  all_day: boolean | null;
  start_at: ColumnType<Date | null, string | null | undefined, string | null>;
  end_at: ColumnType<Date | null, string | null | undefined, string | null>;
  start_date: ColumnType<never, string | null | undefined, string | null>;
  end_date: ColumnType<never, string | null | undefined, string | null>;
  location: string | null;
  created_by: string;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_by: string;
  updated_at: Timestamp;
}

/** Tenant-wide settings (migration 0013). No row = every setting has its default. */
export interface TenantSettingsTable {
  tenant_id: string;
  /** Users may personalize their navigation. */
  allow_nav_personalization: Generated<boolean>;
  /** 1–12; April by default. */
  fiscal_year_start_month: Generated<number>;
  /** Always a public dashboard. Null: the home page shows none. */
  default_dashboard_id: string | null;
  updated_at: Timestamp;
}

/** Default navigation: only the items shown. New tabs are appended by a trigger. */
export interface NavDefaultItemsTable {
  id: Generated<string>;
  tenant_id: string;
  item_type: Generated<NavItemType>;
  /** Null for the pages (レポート, ダッシュボード). */
  object_id: string | null;
  sort_order: number;
}

/** Navigation of one user. Users without rows use the default. */
export interface UserNavigationItemsTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  item_type: Generated<NavItemType>;
  object_id: string | null;
  sort_order: number;
  hidden: Generated<boolean>;
  custom_label: ColumnType<NavCustomLabel | null, string | null, string | null>;
}

/** Last time a user opened a record (最近使ったデータ, at most SEARCH_LIMITS.recentKept per user and object). */
export interface RecentRecordsTable {
  tenant_id: string;
  user_id: string;
  record_id: string;
  viewed_at: Generated<Date>;
}

/** A list view a user created; the built-in ones are not stored. */
export interface ListViewsTable extends TenantScoped {
  object_id: string;
  owner_id: string;
  name: string;
  shared: Generated<boolean>;
  filter_logic: string | null;
  sort_field_id: string | null;
  sort_dir: Generated<'asc' | 'desc'>;
  kanban_group_field_id: string | null;
  kanban_sum_field_id: string | null;
}

export interface ListViewColumnsTable {
  tenant_id: string;
  list_view_id: string;
  object_id: string;
  field_id: string;
  sort_order: number;
}

export interface ListViewFiltersTable {
  tenant_id: string;
  list_view_id: string;
  object_id: string;
  /** 1-based number used in list_views.filter_logic. */
  position: number;
  /** Null when the field was deleted: the view needs fixing. */
  field_id: string | null;
  operator: FilterOperator;
  filter_values: ColumnType<string[], string, string>;
}

/** The view a user used last on an object: a built-in one or a list_views row. */
export interface UserListViewStateTable {
  tenant_id: string;
  user_id: string;
  object_id: string;
  built_in: BuiltInListView | null;
  list_view_id: string | null;
  display: Generated<ListViewDisplay>;
}

export interface ReportsTable extends TenantScoped {
  object_id: string;
  has_parent: Generated<boolean>;
  /** Null with has_parent: the field was deleted, the report needs fixing. */
  relationship_field_id: string | null;
  join_type: Generated<ReportJoin>;
  /** Null only for sample reports. */
  owner_id: string | null;
  folder: ReportFolder;
  sample_key: string | null;
  name: string;
  name_en: string | null;
  description: string | null;
  format: ReportFormat;
  filter_logic: string | null;
  sort_source: Generated<ReportSource>;
  sort_field_id: string | null;
  sort_dir: Generated<'asc' | 'desc'>;
  chart_type: ReportChartType | null;
  chart_fn: 'count' | ReportSummaryFunction | null;
  chart_source: Generated<ReportSource>;
  chart_field_id: string | null;
}

/** A field of a report, in order (1-based). */
interface ReportPart {
  tenant_id: string;
  report_id: string;
  position: number;
  source: Generated<ReportSource>;
}

export interface ReportColumnsTable extends ReportPart {
  field_id: string;
}

export interface ReportFiltersTable extends ReportPart {
  field_id: string | null;
  child_count: Generated<boolean>;
  operator: FilterOperator;
  filter_values: ColumnType<string[], string, string>;
}

export interface ReportGroupingsTable extends ReportPart {
  field_id: string | null;
  date_unit: ReportDateUnit | null;
}

export interface ReportSummariesTable extends ReportPart {
  field_id: string;
  fn: ReportSummaryFunction;
}

export interface DashboardsTable extends TenantScoped {
  /** Null only for the sample dashboard. */
  owner_id: string | null;
  folder: ReportFolder;
  sample_key: string | null;
  name: string;
  name_en: string | null;
  description: string | null;
}

export interface DashboardComponentsTable {
  id: Generated<string>;
  tenant_id: string;
  dashboard_id: string;
  /** Null: the report was deleted, the component needs fixing. */
  report_id: string | null;
  type: DashboardComponentType;
  title: string;
  title_en: string | null;
  measure_fn: 'count' | ReportSummaryFunction;
  /** Null with another function than count: the field was deleted. */
  measure_field_id: string | null;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The dashboard a user chose for the home page; no row = the tenant's default. */
export interface UserHomeSettingsTable {
  tenant_id: string;
  user_id: string;
  dashboard_id: string;
}

// record_search is not listed: the app role cannot read it (only search_records() can).
export interface Database {
  tenants: TenantsTable;
  profiles: ProfilesTable;
  roles: RolesTable;
  users: UsersTable;
  object_definitions: ObjectDefinitionsTable;
  field_definitions: FieldDefinitionsTable;
  picklist_values: PicklistValuesTable;
  page_layouts: PageLayoutsTable;
  page_layout_items: PageLayoutItemsTable;
  object_permissions: ObjectPermissionsTable;
  field_permissions: FieldPermissionsTable;
  sessions: SessionsTable;
  records: RecordsTable;
  record_history: RecordHistoryTable;
  notes: NotesTable;
  attachments: AttachmentsTable;
  activities: ActivitiesTable;
  tenant_settings: TenantSettingsTable;
  nav_default_items: NavDefaultItemsTable;
  user_navigation_items: UserNavigationItemsTable;
  recent_records: RecentRecordsTable;
  list_views: ListViewsTable;
  list_view_columns: ListViewColumnsTable;
  list_view_filters: ListViewFiltersTable;
  user_list_view_state: UserListViewStateTable;
  reports: ReportsTable;
  report_columns: ReportColumnsTable;
  report_filters: ReportFiltersTable;
  report_groupings: ReportGroupingsTable;
  report_summaries: ReportSummariesTable;
  dashboards: DashboardsTable;
  dashboard_components: DashboardComponentsTable;
  user_home_settings: UserHomeSettingsTable;
}

export function createDatabase(connectionString: string, maxConnections = 10): Kysely<Database> {
  return new Kysely<Database>({
    dialect: new PostgresDialect({
      pool: new Pool({ connectionString, max: maxConnections }),
    }),
  });
}
