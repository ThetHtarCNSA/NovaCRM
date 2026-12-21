import type { FieldConfigInput, FieldTypeKey } from '@novacrm/shared';

/**
 * Standard fields of the standard objects (CLAUDE.md §8).
 * The first field of every object is its record-name field (is_name_field):
 * it maps to records.name and cannot be deleted or removed from a layout.
 *
 * Picklist values: `api_name` is what records store; labels are display-only.
 */

export interface StandardPicklistValue {
  api_name: string;
  label_ja: string;
  label_en: string;
}

export interface StandardFieldSpec<K extends FieldTypeKey = FieldTypeKey> {
  api_name: string;
  label_ja: string;
  label_en: string;
  type: K;
  required?: boolean;
  is_name_field?: boolean;
  /** Type settings (validated with the shared registry). */
  settings?: FieldConfigInput<K>;
  /** Lookup target: api_name of a standard object provisioned earlier. */
  lookup_to?: string;
  picklist?: readonly StandardPicklistValue[];
}

/** Helper that keeps `settings` typed per field type. */
function field<K extends FieldTypeKey>(spec: StandardFieldSpec<K>): StandardFieldSpec {
  return spec as unknown as StandardFieldSpec;
}

const nameField = (label_ja: string, label_en: string) =>
  field({
    api_name: 'Name',
    label_ja,
    label_en,
    type: 'text',
    required: true,
    is_name_field: true,
    settings: { length: 255 },
  });

const phone = field({ api_name: 'Phone', label_ja: '電話', label_en: 'Phone', type: 'phone' });
const email = field({ api_name: 'Email', label_ja: 'メール', label_en: 'Email', type: 'email' });

/** Lookup to Account (on delete of the account: clear the value). */
const accountLookup = (relatedListJa: string, relatedListEn: string) =>
  field({
    api_name: 'Account',
    label_ja: '取引先',
    label_en: 'Account',
    type: 'lookup',
    lookup_to: 'Account',
    settings: {
      // Replaced with the provisioned Account id by provisionTenant().
      related_object_id: '00000000-0000-7000-8000-000000000000',
      related_list_label_ja: relatedListJa,
      related_list_label_en: relatedListEn,
      on_delete: 'clear',
    },
  });

export const STANDARD_FIELDS: Readonly<Record<string, readonly StandardFieldSpec[]>> = {
  Account: [
    nameField('取引先名', 'Account Name'),
    phone,
    field({ api_name: 'Website', label_ja: 'Web サイト', label_en: 'Website', type: 'url' }),
    field({
      api_name: 'Industry',
      label_ja: '業種',
      label_en: 'Industry',
      type: 'picklist',
      settings: { restricted: true },
      picklist: [
        { api_name: 'Manufacturing', label_ja: '製造', label_en: 'Manufacturing' },
        { api_name: 'IT', label_ja: '情報通信', label_en: 'IT & Communications' },
        { api_name: 'Finance', label_ja: '金融', label_en: 'Finance' },
        { api_name: 'Retail', label_ja: '小売', label_en: 'Retail' },
        { api_name: 'Other', label_ja: 'その他', label_en: 'Other' },
      ],
    }),
    field({
      api_name: 'NumberOfEmployees',
      label_ja: '従業員数',
      label_en: 'Employees',
      type: 'number',
      settings: { length: 8, decimal_places: 0 },
    }),
    field({
      api_name: 'BillingCity',
      label_ja: '請求先市区郡',
      label_en: 'Billing City',
      type: 'text',
      settings: { length: 40 },
    }),
  ],
  Contact: [
    nameField('取引先責任者名', 'Contact Name'),
    accountLookup('取引先責任者', 'Contacts'),
    field({
      api_name: 'Title',
      label_ja: '役職',
      label_en: 'Title',
      type: 'text',
      settings: { length: 128 },
    }),
    email,
    phone,
  ],
  Lead: [
    nameField('氏名', 'Name'),
    field({
      api_name: 'Company',
      label_ja: '会社名',
      label_en: 'Company',
      type: 'text',
      required: true,
      settings: { length: 255 },
    }),
    email,
    phone,
    field({
      api_name: 'Status',
      label_ja: 'リード状況',
      label_en: 'Lead Status',
      type: 'picklist',
      required: true,
      settings: { restricted: true, first_value_default: true },
      picklist: [
        { api_name: 'New', label_ja: '新規', label_en: 'New' },
        { api_name: 'Working', label_ja: '対応中', label_en: 'Working' },
        { api_name: 'Qualified', label_ja: '評価済み', label_en: 'Qualified' },
        { api_name: 'Unqualified', label_ja: '不採用', label_en: 'Unqualified' },
      ],
    }),
    field({
      api_name: 'LeadSource',
      label_ja: 'リードソース',
      label_en: 'Lead Source',
      type: 'picklist',
      settings: { restricted: true },
      picklist: [
        { api_name: 'Web', label_ja: 'Web', label_en: 'Web' },
        { api_name: 'TradeShow', label_ja: '展示会', label_en: 'Trade Show' },
        { api_name: 'Referral', label_ja: '紹介', label_en: 'Referral' },
      ],
    }),
  ],
  Opportunity: [
    nameField('商談名', 'Opportunity Name'),
    accountLookup('商談', 'Opportunities'),
    field({
      api_name: 'StageName',
      label_ja: 'フェーズ',
      label_en: 'Stage',
      type: 'picklist',
      required: true,
      settings: { restricted: true, first_value_default: true },
      picklist: [
        { api_name: 'Prospecting', label_ja: '見込み', label_en: 'Prospecting' },
        { api_name: 'Qualification', label_ja: '評価', label_en: 'Qualification' },
        { api_name: 'Proposal', label_ja: '提案', label_en: 'Proposal' },
        { api_name: 'Negotiation', label_ja: '交渉', label_en: 'Negotiation' },
        { api_name: 'ClosedWon', label_ja: '成約', label_en: 'Closed Won' },
        { api_name: 'ClosedLost', label_ja: '失注', label_en: 'Closed Lost' },
      ],
    }),
    field({
      api_name: 'Amount',
      label_ja: '金額',
      label_en: 'Amount',
      type: 'currency',
      settings: { length: 16, decimal_places: 0 },
    }),
    field({
      api_name: 'Probability',
      label_ja: '確度 (%)',
      label_en: 'Probability (%)',
      type: 'percent',
      settings: { length: 3, decimal_places: 0 },
    }),
    field({
      api_name: 'CloseDate',
      label_ja: '完了予定日',
      label_en: 'Close Date',
      type: 'date',
      required: true,
    }),
  ],
};
