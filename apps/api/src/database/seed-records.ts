import { tenantToday } from '@novacrm/shared';
import type { Insertable, Transaction } from 'kysely';
import { insertRecords } from '../modules/records/record-store';
import type { ActivitiesTable, Database } from './database';

/**
 * Sample records of the demo tenant (LOCAL DEVELOPMENT ONLY), like the UI
 * prototype: accounts, contacts, leads and opportunities. Company and person
 * names are fictional. Picklist values are stored by api_name; numbers,
 * currencies and percents as decimal strings (Probability "60" = 60%); dates
 * are ISO strings.
 *
 * Idempotent per object: an object that already has records is skipped.
 */

interface Owners {
  admin: string;
  rep: string;
}

const ACCOUNTS = [
  {
    name: '株式会社さくらテクノロジー',
    Industry: 'IT',
    City: '東京都千代田区',
    Employees: 320,
    Phone: '03-1234-5678',
    Web: 'https://sakura-tech.example.jp',
  },
  {
    name: '富士見製作所株式会社',
    Industry: 'Manufacturing',
    City: '静岡県浜松市',
    Employees: 1200,
    Phone: '053-111-2222',
    Web: 'https://fujimi-ss.example.jp',
  },
  {
    name: '青葉フィナンシャル株式会社',
    Industry: 'Finance',
    City: '宮城県仙台市',
    Employees: 540,
    Phone: '022-333-4444',
    Web: 'https://aoba-fin.example.jp',
  },
  {
    name: '株式会社みなとリテール',
    Industry: 'Retail',
    City: '神奈川県横浜市',
    Employees: 2100,
    Phone: '045-555-6666',
    Web: 'https://minato-retail.example.jp',
  },
  {
    name: '北斗ロジスティクス株式会社',
    Industry: 'Other',
    City: '北海道札幌市',
    Employees: 860,
    Phone: '011-777-8888',
    Web: 'https://hokuto-logi.example.jp',
  },
  {
    name: '株式会社なにわシステムズ',
    Industry: 'IT',
    City: '大阪府大阪市',
    Employees: 150,
    Phone: '06-1111-2222',
    Web: 'https://naniwa-sys.example.jp',
  },
  {
    name: '瀬戸内マテリアル株式会社',
    Industry: 'Manufacturing',
    City: '岡山県倉敷市',
    Employees: 670,
    Phone: '086-333-1111',
    Web: 'https://setouchi-mat.example.jp',
  },
  {
    name: '株式会社はかたフーズ',
    Industry: 'Retail',
    City: '福岡県福岡市',
    Employees: 430,
    Phone: '092-444-5555',
    Web: 'https://hakata-foods.example.jp',
  },
] as const;

/** account = index in ACCOUNTS. */
const CONTACTS = [
  {
    name: '山田 太一',
    account: 0,
    Title: '情報システム部長',
    Email: 'yamada@sakura-tech.example.jp',
    Phone: '03-1234-5679',
  },
  {
    name: '佐藤 美咲',
    account: 0,
    Title: '購買担当',
    Email: 'sato@sakura-tech.example.jp',
    Phone: '03-1234-5680',
  },
  {
    name: '鈴木 健',
    account: 1,
    Title: '生産管理課長',
    Email: 'suzuki@fujimi-ss.example.jp',
    Phone: '053-111-2223',
  },
  {
    name: '高橋 由美',
    account: 2,
    Title: '経営企画部 部長',
    Email: 'takahashi@aoba-fin.example.jp',
    Phone: '022-333-4445',
  },
  {
    name: '田中 誠',
    account: 3,
    Title: '店舗開発マネージャー',
    Email: 'tanaka@minato-retail.example.jp',
    Phone: '045-555-6667',
  },
  {
    name: '伊藤 さくら',
    account: 3,
    Title: 'マーケティング担当',
    Email: 'ito@minato-retail.example.jp',
    Phone: '045-555-6668',
  },
  {
    name: '渡辺 大輔',
    account: 4,
    Title: '物流企画課長',
    Email: 'watanabe@hokuto-logi.example.jp',
    Phone: '011-777-8889',
  },
  {
    name: '中村 恵',
    account: 5,
    Title: '代表取締役',
    Email: 'nakamura@naniwa-sys.example.jp',
    Phone: '06-1111-2223',
  },
  {
    name: '小林 翔',
    account: 6,
    Title: '技術部 主任',
    Email: 'kobayashi@setouchi-mat.example.jp',
    Phone: '086-333-1112',
  },
  {
    name: '加藤 愛',
    account: 7,
    Title: '総務部長',
    Email: 'kato@hakata-foods.example.jp',
    Phone: '092-444-5556',
  },
] as const;

const LEADS = [
  {
    name: '松本 拓也',
    Company: '株式会社いろはデザイン',
    Status: 'New',
    LeadSource: 'Web',
    Email: 'matsumoto@iroha-design.example.jp',
    Phone: '03-2222-3333',
  },
  {
    name: '井上 彩',
    Company: '東雲エナジー株式会社',
    Status: 'Working',
    LeadSource: 'TradeShow',
    Email: 'inoue@shinonome-energy.example.jp',
    Phone: '03-4444-5555',
  },
  {
    name: '木村 直樹',
    Company: '株式会社つばさ建設',
    Status: 'Qualified',
    LeadSource: 'Referral',
    Email: 'kimura@tsubasa-kensetsu.example.jp',
    Phone: '052-666-7777',
  },
  {
    name: '林 千尋',
    Company: 'みどり薬品株式会社',
    Status: 'New',
    LeadSource: 'Web',
    Email: 'hayashi@midori-yakuhin.example.jp',
    Phone: '075-888-9999',
  },
  {
    name: '清水 亮',
    Company: '株式会社あおぞら教育',
    Status: 'Unqualified',
    LeadSource: 'TradeShow',
    Email: 'shimizu@aozora-edu.example.jp',
    Phone: '048-123-4567',
  },
  {
    name: '山口 真由',
    Company: '株式会社ひかり通信',
    Status: 'Working',
    LeadSource: 'Referral',
    Email: 'yamaguchi@hikari-tsushin.example.jp',
    Phone: '03-9876-5432',
  },
  {
    name: '森 和也',
    Company: '若葉アグリ株式会社',
    Status: 'New',
    LeadSource: 'Web',
    Email: 'mori@wakaba-agri.example.jp',
    Phone: '026-234-5678',
  },
  {
    name: '池田 奈々',
    Company: '株式会社ゆうひ観光',
    Status: 'Qualified',
    LeadSource: 'TradeShow',
    Email: 'ikeda@yuhi-kanko.example.jp',
    Phone: '098-345-6789',
  },
] as const;

/** Stage → probability (%), like Salesforce's defaults. */
const PROBABILITY: Record<string, number> = {
  Prospecting: 10,
  Qualification: 20,
  Proposal: 50,
  Negotiation: 75,
  ClosedWon: 100,
  ClosedLost: 0,
};

const OPPORTUNITIES = [
  {
    name: '基幹システム刷新',
    account: 0,
    StageName: 'Proposal',
    Amount: 12_000_000,
    CloseDate: '2027-03-31',
  },
  {
    name: 'クラウド移行支援',
    account: 0,
    StageName: 'Negotiation',
    Amount: 4_800_000,
    CloseDate: '2027-01-31',
  },
  {
    name: '生産管理パッケージ導入',
    account: 1,
    StageName: 'Qualification',
    Amount: 25_000_000,
    CloseDate: '2027-06-30',
  },
  {
    name: 'CRM ライセンス 200 席',
    account: 2,
    StageName: 'ClosedWon',
    Amount: 9_600_000,
    CloseDate: '2026-11-30',
  },
  {
    name: '店舗 POS 連携',
    account: 3,
    StageName: 'Prospecting',
    Amount: 7_500_000,
    CloseDate: '2027-05-31',
  },
  {
    name: '会員アプリ開発',
    account: 3,
    StageName: 'ClosedLost',
    Amount: 15_000_000,
    CloseDate: '2026-10-31',
  },
  {
    name: '配送管理ダッシュボード',
    account: 4,
    StageName: 'Proposal',
    Amount: 3_200_000,
    CloseDate: '2027-02-28',
  },
  {
    name: '保守サポート更新',
    account: 5,
    StageName: 'ClosedWon',
    Amount: 1_800_000,
    CloseDate: '2026-12-15',
  },
  {
    name: '品質管理 IoT 実証',
    account: 6,
    StageName: 'Qualification',
    Amount: 6_000_000,
    CloseDate: '2027-04-30',
  },
  {
    name: '受発注 EDI 導入',
    account: 7,
    StageName: 'Negotiation',
    Amount: 5_400_000,
    CloseDate: '2027-01-15',
  },
] as const;

export async function seedSampleRecords(
  trx: Transaction<Database>,
  tenantId: string,
  objectIds: Map<string, string>,
  owners: Owners,
): Promise<Record<string, number>> {
  const ctx = { tenantId, userId: owners.admin };
  const ownerOf = (i: number) => (i % 2 === 0 ? owners.admin : owners.rep);
  const counts: Record<string, number> = {};

  const objectId = (apiName: string) => {
    const id = objectIds.get(apiName);
    if (!id) throw new Error(`standard object ${apiName} is missing`);
    return id;
  };
  const isEmpty = async (id: string) =>
    !(await trx.selectFrom('records').select('id').where('object_id', '=', id).executeTakeFirst());

  // Accounts first: contacts and opportunities look them up by name.
  const accountObject = objectId('Account');
  if (await isEmpty(accountObject)) {
    await insertRecords(
      trx,
      ctx,
      accountObject,
      ACCOUNTS.map((a, i) => ({
        name: a.name,
        ownerId: ownerOf(i),
        data: {
          Phone: a.Phone,
          Website: a.Web,
          Industry: a.Industry,
          NumberOfEmployees: String(a.Employees),
          BillingCity: a.City,
        },
      })),
    );
    counts.Account = ACCOUNTS.length;
  }
  const accounts = await trx
    .selectFrom('records')
    .select(['id', 'name'])
    .where('object_id', '=', accountObject)
    .execute();
  const accountId = (i: number) => accounts.find((a) => a.name === ACCOUNTS[i]!.name)?.id ?? null;

  const contactObject = objectId('Contact');
  if (await isEmpty(contactObject)) {
    await insertRecords(
      trx,
      ctx,
      contactObject,
      CONTACTS.map((c, i) => ({
        name: c.name,
        ownerId: ownerOf(i),
        data: { Account: accountId(c.account), Title: c.Title, Email: c.Email, Phone: c.Phone },
      })),
    );
    counts.Contact = CONTACTS.length;
  }

  const leadObject = objectId('Lead');
  if (await isEmpty(leadObject)) {
    await insertRecords(
      trx,
      ctx,
      leadObject,
      LEADS.map(({ name, ...data }, i) => ({ name, ownerId: ownerOf(i), data })),
    );
    counts.Lead = LEADS.length;
  }

  const opportunityObject = objectId('Opportunity');
  if (await isEmpty(opportunityObject)) {
    await insertRecords(
      trx,
      ctx,
      opportunityObject,
      OPPORTUNITIES.map((o, i) => ({
        name: o.name,
        ownerId: ownerOf(i),
        data: {
          Account: accountId(o.account),
          StageName: o.StageName,
          Amount: String(o.Amount),
          Probability: String(PROBABILITY[o.StageName]),
          CloseDate: o.CloseDate,
        },
      })),
    );
    counts.Opportunity = OPPORTUNITIES.length;
  }
  const activities = await seedActivities(trx, tenantId, owners);
  if (activities > 0) counts.Activity = activities;
  return counts;
}

/** ToDos and events around today (skipped when the tenant has any). */
async function seedActivities(
  trx: Transaction<Database>,
  tenantId: string,
  owners: Owners,
): Promise<number> {
  const existing = await trx
    .selectFrom('activities')
    .select('id')
    .where('tenant_id', '=', tenantId)
    .executeTakeFirst();
  if (existing) return 0;
  const records = await trx
    .selectFrom('records')
    .select(['id', 'name'])
    .where('tenant_id', '=', tenantId)
    .where('is_deleted', '=', false)
    .execute();
  // null when an admin renamed or deleted the sample record.
  const idOf = (name: string) => records.find((r) => r.name === name)?.id ?? null;
  const DAY = 86_400_000;
  const day = (offset: number) => tenantToday(new Date(Date.now() + offset * DAY));
  const common = {
    tenant_id: tenantId,
    assignee_id: owners.admin,
    created_by: owners.admin,
    updated_by: owners.admin,
  };
  const task = (
    subject: string,
    dueDate: string | null,
    more: Partial<Insertable<ActivitiesTable>> = {},
  ): Insertable<ActivitiesTable> => ({
    ...common,
    kind: 'task',
    subject,
    description: '',
    status: 'not_started',
    priority: 'normal',
    due_date: dueDate,
    ...more,
  });
  const event = (
    subject: string,
    times: Partial<Insertable<ActivitiesTable>>,
  ): Insertable<ActivitiesTable> => ({
    ...common,
    kind: 'event',
    subject,
    description: '',
    all_day: false,
    location: '',
    ...times,
  });
  const rows = [
    task('見積書を送付する', day(-2), {
      related_id: idOf('基幹システム刷新'),
      who_id: idOf('山田 太一'),
      priority: 'high',
    }),
    task('契約条件を確認する', day(0), { related_id: idOf('クラウド移行支援') }),
    task('導入事例の資料を準備する', day(5), { who_id: idOf('佐藤 美咲') }),
    task('新規リードに電話する', day(3), {
      who_id: idOf('松本 拓也'),
      assignee_id: owners.rep,
    }),
    task('提案書を送付する', day(-7), {
      related_id: idOf('基幹システム刷新'),
      status: 'completed',
      completed_at: new Date(Date.now() - 7 * DAY),
    }),
    event('定例打ち合わせ', {
      who_id: idOf('山田 太一'),
      start_at: `${day(2)}T10:00:00+09:00`,
      end_at: `${day(2)}T11:00:00+09:00`,
      location: 'オンライン',
    }),
    event('IT 展示会', {
      related_id: idOf('株式会社さくらテクノロジー'),
      all_day: true,
      start_date: day(10),
      end_date: day(11),
      location: '東京ビッグサイト',
    }),
  ];
  await trx.insertInto('activities').values(rows).execute();
  return rows.length;
}
