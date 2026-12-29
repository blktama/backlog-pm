// デモデータ（モックと同じ内容。Backlog未接続時の表示確認と、モックとの見比べに使う）
import type { Issue, Milestone, Priority, Project } from '../lib/types.ts'
import type { BCustomField } from '../lib/backlog.ts'

/** デモでの「今日」。モックと同じ日に固定する */
export const DEMO_TODAY = '2026-12-05'

export const DEMO_SPACE = { host: 'example.backlog.jp', me: '青木' }

/** スペースのメンバー（メンバー画面の並び順。Backlogではユーザー一覧の順） */
export const DEMO_MEMBERS = ['佐藤 健', '田中 翔', '鈴木 美咲', '高橋 由衣', '伊藤 大輔', '渡辺 彩']

export const DEMO_PROJECTS: Project[] = [
  { id: 1, host: 'example.backlog.jp', key: 'KAN', name: '基幹刷新', color: '#7FB4FF' },
  { id: 2, host: 'example.backlog.jp', key: 'SAL', name: '販売管理', color: '#7DDBB1' },
  { id: 3, host: 'example.backlog.jp', key: 'MOB', name: 'モバイル対応', color: '#E9B872' },
  { id: 4, host: 'example.backlog.jp', key: 'HRE', name: '人事評価', color: '#C39BF5' }
]

export const DEMO_MILESTONES: Milestone[] = [
  { id: 1, projectKey: 'KAN', name: '要件定義完了', due: '2026-11-27' },
  { id: 2, projectKey: 'KAN', name: '基本設計完了', due: '2026-12-11', description: '帳票の仕様が顧客確認待ち（回答 12/9 予定）' },
  { id: 3, projectKey: 'KAN', name: '詳細設計完了', due: '2026-12-25' },
  { id: 4, projectKey: 'KAN', name: '実装完了', due: '2027-01-22', description: '1月から1名追加の予定' },
  { id: 5, projectKey: 'KAN', name: '結合テスト完了', due: '2027-03-31' },
  { id: 6, projectKey: 'KAN', name: '本番移行', due: '2027-06-30' },
  { id: 11, projectKey: 'SAL', name: '実装', due: '2026-12-18' },
  { id: 12, projectKey: 'SAL', name: '受入テスト', due: '2027-01-15' },
  { id: 13, projectKey: 'SAL', name: 'リリース', due: '2027-01-29' },
  { id: 21, projectKey: 'MOB', name: 'UI設計', due: '2026-12-25', description: 'デザイン会社の決定が2週間遅れ' },
  { id: 22, projectKey: 'MOB', name: 'β版', due: '2027-02-26' }
]

type Row = [key: string, summary: string, assignee: string | null, status: Issue['status'], ms: number | null, start: string | null, due: string | null,
  opt?: Partial<Pick<Issue, 'parentKey' | 'actualStart' | 'actualEnd' | 'estimatedHours' | 'actualHours' | 'predecessors' | 'description'>>]

/** 詳細（本文）の見本。詳細のない課題も残す */
const DESC_SCREEN = '## 目的\n受注まわりの画面の構成を決めます。\n\n## 進め方\n- 一覧画面\n- 詳細画面\n- 帳票\n\n画面の一覧：https://example.com/design/screens'
const DESC_DETAIL = `## 対象
受注の詳細画面（参照・修正）

## 決めること
- 表示する項目と並び順
- 修正できる項目と、入力のチェック
- 修正の履歴の出し方

## 参考
画面遷移図：https://example.com/design/order-detail?rev=3
現行の操作手順（http://intranet.example.com/manual/order）も確認してください。

顧客からの要望：「明細が20行を超えても、合計金額がいつも見えるようにしてほしい」`
const DESC_AUTH = '認証まわりのAPIを設計します。\n- ログイン／ログアウト\n- トークンの更新\n\n詳細画面設計（KAN-12）が終わってから着手します。'

const ROWS: Row[] = [
  ['KAN-1', '現行業務ヒアリング', '佐藤 健', '完了', 1, '2026-10-05', '2026-10-30', { actualStart: '2026-10-05', actualEnd: '2026-10-30', estimatedHours: 60, actualHours: 58 }],
  ['KAN-2', '要件定義書作成', '田中 翔', '完了', 1, '2026-10-26', '2026-11-27', { actualStart: '2026-10-27', actualEnd: '2026-11-27', estimatedHours: 80, actualHours: 84 }],
  ['KAN-10', '画面設計', '佐藤 健', '処理中', 2, '2026-11-30', '2026-12-11', { actualStart: '2026-12-01', estimatedHours: 40, actualHours: 18.5, description: DESC_SCREEN }],
  ['KAN-11', '一覧画面設計', '佐藤 健', '完了', 2, '2026-11-30', '2026-12-02', { parentKey: 'KAN-10', actualStart: '2026-12-01', actualEnd: '2026-12-04', estimatedHours: 12, actualHours: 16 }],
  ['KAN-12', '詳細画面設計', '田中 翔', '処理中', 2, '2026-12-02', '2026-12-08', { parentKey: 'KAN-10', actualStart: '2026-12-03', estimatedHours: 16, actualHours: 6.5, description: DESC_DETAIL }],
  ['KAN-13', '帳票設計', '鈴木 美咲', '未対応', 2, '2026-12-03', '2026-12-10', { parentKey: 'KAN-10', estimatedHours: 16 }],
  ['KAN-14', 'DB設計', '高橋 由衣', '処理済み', 2, '2026-11-30', '2026-12-04', { actualStart: '2026-11-30', actualEnd: '2026-12-04', estimatedHours: 16, actualHours: 15 }],
  ['KAN-20', 'API設計', '田中 翔', '未対応', 3, '2026-12-09', '2026-12-25', { estimatedHours: 56 }],
  ['KAN-21', '認証API設計', '田中 翔', '未対応', 3, '2026-12-09', '2026-12-15', { parentKey: 'KAN-20', estimatedHours: 16, predecessors: ['KAN-12'], description: DESC_AUTH }],
  ['KAN-22', '受注API設計', '高橋 由衣', '未対応', 3, '2026-12-14', '2026-12-21', { parentKey: 'KAN-20', estimatedHours: 20 }],
  ['KAN-23', '在庫API設計', '鈴木 美咲', '未対応', 3, '2026-12-17', '2026-12-25', { parentKey: 'KAN-20', estimatedHours: 20 }],
  ['KAN-24', '結合テスト計画', '佐藤 健', '未対応', 3, '2026-12-21', '2027-01-08', { estimatedHours: 24 }],
  // スケジュールの気づきの見本：期日が近いマイルストーンなのに予定・担当がない
  ['KAN-25', '帳票出力の設計', null, '未対応', 3, null, null],
  ['KAN-30', '画面実装', '佐藤 健', '未対応', 4, '2027-01-06', '2027-01-22', { estimatedHours: 80 }],
  ['KAN-32', '一覧画面実装', '佐藤 健', '未対応', 4, '2027-01-06', '2027-01-13', { parentKey: 'KAN-30', estimatedHours: 20 }],
  ['KAN-33', '詳細画面実装', '田中 翔', '未対応', 4, '2027-01-12', '2027-01-19', { parentKey: 'KAN-30', estimatedHours: 24 }],
  ['KAN-34', '帳票実装', '鈴木 美咲', '未対応', 4, '2027-01-12', '2027-01-22', { parentKey: 'KAN-30', estimatedHours: 20 }],
  ['KAN-35', 'マスタ画面実装', '高橋 由衣', '未対応', 4, '2027-01-14', '2027-01-22', { parentKey: 'KAN-30', estimatedHours: 16 }],
  ['KAN-31', 'バッチ実装', '高橋 由衣', '未対応', 4, '2027-01-12', '2027-01-22', { estimatedHours: 32 }],
  ['KAN-40', '結合テスト', '田中 翔', '未対応', 5, '2027-01-25', '2027-03-19', { estimatedHours: 160 }],
  ['KAN-41', '性能テスト', '高橋 由衣', '未対応', 5, '2027-03-01', '2027-03-31', { estimatedHours: 60 }],
  ['KAN-50', '移行リハーサル', '佐藤 健', '未対応', 6, '2027-04-05', '2027-06-11', { estimatedHours: 80 }],
  ['KAN-51', '利用者教育', '鈴木 美咲', '未対応', 6, '2027-04-12', '2027-06-25', { estimatedHours: 40 }],
  ['KAN-52', '本番移行作業', '佐藤 健', '未対応', 6, '2027-06-21', '2027-06-30', { estimatedHours: 24 }],
  // 以下はメンバー画面（プロジェクト横断の負荷）用。モック members-focus の田中 翔・W52 の7件を含む
  ['SAL-20', '基本設計', '伊藤 大輔', '完了', null, '2026-10-01', '2026-10-30', { actualStart: '2026-10-01', actualEnd: '2026-10-30', estimatedHours: 80, actualHours: 76 }],
  ['SAL-30', '受注画面改修', '伊藤 大輔', '処理中', 11, '2026-11-30', '2026-12-11', { actualStart: '2026-11-30', estimatedHours: 40, actualHours: 20 }],
  ['SAL-31', '出荷連携', '渡辺 彩', '未対応', 11, '2026-12-08', '2026-12-18', { estimatedHours: 32 }],
  ['SAL-25', '受注データ移行の確認', '渡辺 彩', '処理中', 11, '2026-11-24', '2026-12-01', { actualStart: '2026-11-24', estimatedHours: 12, actualHours: 10 }],
  ['SAL-41', '請求書出力改修', '田中 翔', '未対応', 11, '2026-12-14', '2026-12-24', { estimatedHours: 24 }],
  ['SAL-44', '帳票レイアウト修正', '田中 翔', '未対応', 12, '2026-12-21', '2026-12-23', { estimatedHours: 8 }],
  ['SAL-45', '受入テスト準備', '田中 翔', '未対応', 12, '2026-12-22', '2027-01-08', { estimatedHours: 24 }],
  ['SAL-47', '請求データ移行確認', '田中 翔', '未対応', 12, '2026-12-18', '2026-12-28', { estimatedHours: 16 }],
  ['SAL-50', '受入テスト', '伊藤 大輔', '未対応', 12, '2027-01-04', '2027-01-15', { estimatedHours: 40 }],
  ['SAL-51', '受入テスト支援', '渡辺 彩', '未対応', 12, '2027-01-04', '2027-01-15', { estimatedHours: 24 }],
  ['SAL-52', 'リリース準備', '高橋 由衣', '未対応', 13, '2027-01-18', '2027-01-29', { estimatedHours: 16 }],
  ['SAL-53', '本番切替', '伊藤 大輔', '未対応', 13, '2027-01-25', '2027-01-29', { estimatedHours: 16 }],
  ['MOB-05', 'デザインガイド', '鈴木 美咲', '処理中', 21, '2026-11-30', '2026-12-09', { actualStart: '2026-11-30', estimatedHours: 24, actualHours: 14 }],
  ['MOB-08', 'ログイン画面', '田中 翔', '未対応', 21, '2026-12-16', '2026-12-25', { estimatedHours: 24 }],
  ['MOB-11', 'プッシュ通知設計', '田中 翔', '未対応', 21, '2026-12-24', '2027-01-06', { estimatedHours: 16 }],
  ['MOB-12', '画面遷移レビュー', '田中 翔', '未対応', 21, '2026-12-21', '2026-12-22', { estimatedHours: 4 }],
  ['MOB-14', 'ホーム画面', '渡辺 彩', '未対応', 21, '2026-12-14', '2026-12-25', { estimatedHours: 32 }],
  ['MOB-15', '設定画面', '高橋 由衣', '未対応', 21, '2026-12-14', '2026-12-22', { estimatedHours: 16 }],
  ['MOB-16', '通知設定画面', '伊藤 大輔', '未対応', 21, '2026-12-07', '2026-12-18', { estimatedHours: 20 }],
  ['MOB-20', 'API結合', '伊藤 大輔', '未対応', 22, '2027-01-12', '2027-02-05', { estimatedHours: 60 }],
  ['MOB-21', 'オフライン対応', '渡辺 彩', '未対応', 22, '2027-01-25', '2027-02-19', { estimatedHours: 60 }],
  ['MOB-22', 'β版テスト', '鈴木 美咲', '未対応', 22, '2027-02-08', '2027-02-26', { estimatedHours: 40 }],
  ['MOB-23', 'ストア申請準備', '伊藤 大輔', '未対応', 22, '2027-02-15', '2027-02-26', { estimatedHours: 16 }],
  ['MOB-24', 'β配布', '渡辺 彩', '未対応', 22, '2027-02-22', '2027-02-26', { estimatedHours: 8 }],
  ['HRE-1', 'キックオフ準備', '渡辺 彩', '未対応', null, '2027-01-04', '2027-01-11', { estimatedHours: 8 }],
  ['HRE-2', '現行制度ヒアリング', '伊藤 大輔', '未対応', null, '2027-01-12', '2027-02-12', { estimatedHours: 40 }]
]

/** 種別・カテゴリー・優先度（モック gantt-allcols と同じ。載っていない課題はタスク・中） */
const EXTRA: Record<string, [string, string, Priority]> = {
  'KAN-10': ['タスク', '画面', '中'], 'KAN-11': ['タスク', '画面', '中'], 'KAN-12': ['タスク', '画面', '高'], 'KAN-13': ['タスク', '帳票', '低'],
  'KAN-14': ['タスク', 'DB', '高'], 'KAN-20': ['タスク', 'API', '中'], 'KAN-21': ['タスク', 'API', '高'], 'KAN-22': ['タスク', 'API', '中'],
  'KAN-23': ['要望', 'API', '中'], 'KAN-24': ['タスク', 'テスト', '中'], 'KAN-30': ['タスク', '画面', '中'], 'KAN-31': ['タスク', 'バッチ', '中']
}

/** 基幹刷新の大区分・中区分・小区分（画面）（載っていない課題は未設定。小区分はフェーズをまたいで同じ画面に付く） */
const AREA: Record<string, [string, string, string?]> = {
  'KAN-1': ['共通基盤', '業務要件'], 'KAN-2': ['共通基盤', '業務要件'], 'KAN-14': ['共通基盤', 'データベース'],
  'KAN-10': ['受注管理', '受注登録', '受注入力画面'], 'KAN-11': ['受注管理', '受注登録'], 'KAN-12': ['受注管理', '受注登録'], 'KAN-13': ['受注管理', '受注登録'],
  'KAN-20': ['受注管理', '受注検索', '受注検索画面'], 'KAN-21': ['共通基盤', '認証'], 'KAN-22': ['受注管理', '受注検索'], 'KAN-23': ['在庫管理', '在庫照会'],
  'KAN-30': ['在庫管理', '在庫照会', '在庫一覧画面'], 'KAN-32': ['在庫管理', '在庫照会'], 'KAN-33': ['在庫管理', '在庫照会'], 'KAN-34': ['在庫管理', '在庫照会'], 'KAN-35': ['在庫管理', '在庫照会'],
  'KAN-31': ['在庫管理', '在庫引当', '引当画面'], 'KAN-40': ['受注管理', '受注登録', '受注入力画面'],
  'KAN-50': ['共通基盤', '移行'], 'KAN-51': ['共通基盤', '移行'], 'KAN-52': ['共通基盤', '移行']
}

export const DEMO_ISSUES: Issue[] = ROWS.map(([key, summary, assignee, status, ms, start, due, o = {}]) => ({
  description: o.description,
  ...(AREA[key] ? {
    cf: { 大区分: AREA[key][0], 中区分: AREA[key][1], ...(AREA[key][2] ? { 小区分: AREA[key][2] } : {}) } as Record<string, string>
  } : {}),
  attrs: {
    ...(AREA[key] ? { 7: AREA[key][0], 8: AREA[key][1], ...(AREA[key][2] ? { 9: AREA[key][2] } : {}) } : {}),
    ...(o.predecessors?.length ? { 3: o.predecessors.join(',') } : {})
  } as Record<number, string>,
  key, projectKey: key.split('-')[0], summary, assignee, status, milestoneId: ms, start, due,
  parentKey: o.parentKey ?? null, actualStart: o.actualStart ?? null, actualEnd: o.actualEnd ?? null,
  estimatedHours: o.estimatedHours ?? null, actualHours: o.actualHours ?? null, predecessors: o.predecessors ?? [],
  issueType: EXTRA[key]?.[0] ?? 'タスク', categories: EXTRA[key] ? [EXTRA[key][1]] : [], priority: EXTRA[key]?.[2] ?? '中'
}))

/** 設定画面のデモ：スペースで参加しているプロジェクト（モック settings と同じ） */
export const DEMO_ALL_PROJECTS = [
  { id: 1, key: 'KAN', name: '基幹刷新' },
  { id: 2, key: 'SAL', name: '販売管理' },
  { id: 3, key: 'MOB', name: 'モバイル対応' },
  { id: 4, key: 'HRE', name: '人事評価' },
  { id: 5, key: 'PTL', name: '社内ポータル' },
  { id: 6, key: 'OLD', name: '旧基幹保守' }
]

/** プロジェクトの参加メンバー（人数はモック settings と同じ） */
const people = (n: number) => [...DEMO_MEMBERS, '山本 拓', '中村 葵', '小林 誠', '加藤 舞', '吉田 剛', '山田 優'].slice(0, n)
export const DEMO_USERS: Record<string, string[]> = { KAN: people(8), SAL: people(6), MOB: people(5), HRE: people(4), PTL: people(12), OLD: people(3) }

/** カスタム属性（人事評価には「先行課題」がない） */
const full: BCustomField[] = [{ id: 1, typeId: 4, name: '実績開始日' }, { id: 2, typeId: 4, name: '実績終了日' }, { id: 3, typeId: 1, name: '先行課題' }]
/** 販売管理だけ、バグに必須の属性がある（課題の追加・編集で必須の入力を確かめるため。バグの種別IDは 22） */
const sal: BCustomField[] = [...full,
  { id: 4, typeId: 5, name: '発生環境', required: true, applicableIssueTypes: [22], items: [{ id: 41, name: '本番' }, { id: 42, name: '検証' }, { id: 43, name: '開発' }] },
  { id: 5, typeId: 6, name: '影響範囲', items: [{ id: 51, name: '受注' }, { id: 52, name: '請求' }, { id: 53, name: '在庫' }] },
  { id: 6, typeId: 2, name: '再現手順', applicableIssueTypes: [22] }]
/** 基幹刷新だけ、機能の区分（大区分・中区分・小区分）がある（まとめ方を確かめるため） */
const kan: BCustomField[] = [...full,
  { id: 7, typeId: 5, name: '大区分', items: ['受注管理', '在庫管理', '共通基盤'].map((name, i) => ({ id: 71 + i, name })) },
  { id: 8, typeId: 5, name: '中区分', items: ['受注登録', '受注検索', '在庫照会', '在庫引当', '業務要件', 'データベース', '認証', '移行'].map((name, i) => ({ id: 81 + i, name })) },
  { id: 9, typeId: 5, name: '小区分', items: ['受注入力画面', '受注検索画面', '在庫一覧画面', '引当画面'].map((name, i) => ({ id: 91 + i, name })) }]
export const DEMO_FIELDS: Record<string, BCustomField[]> = { KAN: kan, SAL: sal, MOB: full, HRE: full.slice(0, 2) }
/** カテゴリー（どのプロジェクトも同じ） */
export const DEMO_CATEGORIES = ['画面', '帳票', 'DB', 'API', 'テスト', 'バッチ'].map((name, i) => ({ id: i + 1, name }))

/** メンバー画面のデモ：左メニューに登録していないプロジェクトで、メンバーが担当している課題 */
export const DEMO_EXT_ISSUES: Issue[] = ([
  ['PTL-31', 'お知らせ画面の改修', '佐藤 健', '処理中', '2026-11-30', '2026-12-18', 16],
  ['PTL-35', 'アクセスログの集計', '佐藤 健', '未対応', '2026-12-14', '2026-12-25', 12],
  ['PTL-40', '検索の高速化', '鈴木 美咲', '未対応', '2027-01-11', '2027-01-29', 24],
  ['OLD-102', '月次バッチの障害対応', '田中 翔', '処理中', '2026-12-01', '2026-12-11', 8],
  ['OLD-108', '帳票の文言修正', '高橋 由衣', '完了', '2026-11-16', '2026-11-20', 4]
] as const).map(([key, summary, assignee, status, start, due, h]) => ({
  key, projectKey: key.split('-')[0], summary, assignee, status, milestoneId: null, start, due,
  parentKey: null, actualStart: null, actualEnd: null, estimatedHours: h, actualHours: null, predecessors: [],
  issueType: 'タスク', categories: [], priority: '中'
}))
