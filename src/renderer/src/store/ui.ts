// 表示設定の状態。各自のPCに保存し、次回起動時に復元する（共有データはBacklog側に置く）
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { NEAR_WEEKS, clampWeeks } from '../lib/gaps.ts'
import { STALL_DAYS, clampStallDays } from '../lib/stall.ts'
import type { Zoom } from '../lib/timeline.ts'
import { NO_FILTERS, type Filters } from '../lib/tree.ts'
import type { StatusName } from '../lib/types.ts'
import type { LoadFilters, Metric } from '../lib/load.ts'
import { DEFAULT_COLUMNS, NAME_MAX, NAME_MIN, NAME_W, type ColId } from '../lib/columns.ts'
import { DEMO } from './mode.ts'
import type { ExtraCol } from '../lib/report.ts'

/** 左のメニューの幅（既定・最小・最大） */
export const SIDE_W = 208, SIDE_MIN = 150, SIDE_MAX = 420
/** 保存形式（persist の version）のうち、今の形へ移せるいちばん古い版。これより古い保存値・設定ファイルは使えない */
export const UI_MIN_VERSION = 3

export type Screen = { kind: 'gantt'; projectKey: string } | { kind: 'plan'; projectKey: string } | { kind: 'members' } | { kind: 'planAll' } | { kind: 'settings' } | { kind: 'person'; name: string }

/** 大線表の表示（プロジェクトの大線表と全プロジェクトの大線表で共通） */
export interface PlanPrefs {
  /** 時間軸の区切り：月／四半期 */
  unit: 'month' | 'quarter'
  /** イナズマ線を出す */
  zig: boolean
  /** 表示する期間 'YYYY-MM'（未設定なら工程の全体が入るように自動） */
  from: string | null
  to: string | null
  /** 開いた行（プロジェクトの大線表は「KEY:マイルストーンID」、全プロジェクトはプロジェクトのキー） */
  open: string[]
  /** 全プロジェクトの大線表に出すプロジェクト（null＝全部） */
  projects: string[] | null
  /** 名前の列の幅（見出しの右端をドラッグで変える） */
  nameW: number
  /** プロジェクトの大線表の条件（プロジェクトのキーごと。ガントの条件とは別。工程の進みは条件に合う課題で数える） */
  filters: Record<string, Filters>
}
/** 大線表の名前の列の幅：既定・最小・最大 */
export const PLAN_NAME_W = 260, PLAN_NAME_MIN = 160, PLAN_NAME_MAX = 640
export const DEFAULT_PLAN: PlanPrefs = { unit: 'month', zig: true, from: null, to: null, open: [], projects: null, nameW: PLAN_NAME_W, filters: {} }

/** プロジェクトごとのガント表示（起点・ズームは画面ごとに記憶） */
export interface GanttPrefs {
  /** 起点（左端の日付）'YYYY-MM-DD'。未設定なら今週の月曜 */
  origin: string | null
  zoom: Zoom
  /** たたんだ親課題のキーとマイルストーン行のID */
  collapsed: string[]
  /** このプロジェクトで最後に使った検索条件と、そのときの保存した表示（なし＝まだ開いていない） */
  filters?: Filters
  view?: string | null
  /** まとめ方（'ms'・'cat'・'type'・'f:<属性ID>'、2段まで）。なし＝マイルストーン */
  group?: string[]
}

/** 属性の条件を1つ外す（残りがなければ条件なし） */
export function withoutAttr(attrs: Record<string, string[]> | null | undefined, id: string): Record<string, string[]> | null {
  if (!attrs) return null
  const rest = Object.fromEntries(Object.entries(attrs).filter(([k, v]) => k !== id && v?.length))
  return Object.keys(rest).length ? rest : null
}
/** 条件の種類。f:<属性ID> はリストの属性（大区分など）の条件 */
export type FilterId = 'assignee' | 'status' | 'sort' | 'milestone' | 'type' | 'keyword' | 'missing' | `f:${number}`
/** 条件を1つ外す */
export function withoutFilter(f: Filters, id: FilterId): Filters {
  return id === 'assignee' ? { ...f, assignees: null }
    : id === 'status' ? { ...f, statuses: null, doneThisWeek: false }
    : id === 'milestone' ? { ...f, milestones: null }
    : id === 'type' ? { ...f, types: null }
    : id === 'keyword' ? { ...f, keyword: null }
    : id === 'missing' ? { ...f, missing: null }
    : id.startsWith('f:') ? { ...f, attrs: withoutAttr(f.attrs, id.slice(2)) }
    : { ...f, sort: null }
}

/** 保存した表示：条件・並べ替え・列・表示の切替・表示単位 */
export interface SavedView {
  name: string
  /** 保存したプロジェクト（マイルストーンの条件はそこでだけ効く） */
  projectKey?: string
  filters: Filters
  flat: boolean
  forecast: boolean
  overlay: boolean
  columns: ColId[]
  zoom: Zoom
  /** まとめ方（プロジェクトのガント・大線表。保存したプロジェクトの属性） */
  group?: string[]
  /** どの画面の表示か（なし＝ガント）。メンバー画面なら members の条件、大線表なら plan の表示で開く */
  screen?: 'members' | 'planAll' | 'plan'
  members?: Pick<MembersPrefs, 'projects' | 'statuses' | 'metric' | 'external'>
  /** 大線表：出すプロジェクト・期間・区切り・イナズマ線 */
  plan?: Pick<PlanPrefs, 'projects' | 'from' | 'to' | 'unit' | 'zig'>
}

/** 人の画面の表示設定（人ごとに記憶） */
export interface PersonPrefs {
  zoom?: Zoom
  collapsed?: string[]
  /** 状態の絞り込み（null＝完了以外、'all'＝すべて、配列＝選んだ状態） */
  statuses?: StatusName[] | 'all' | null
  /** 直近7日に完了した課題も含める */
  doneThisWeek?: boolean
  /** プロジェクトの絞り込み（null＝すべて） */
  projects?: string[] | null
  /** キーワード検索 */
  keyword?: string | null
  /** 予定日未設定の課題も出す */
  showNoPlan?: boolean
}

/** メンバー画面の表示（起点は画面ごとに記憶） */
export interface MembersPrefs extends LoadFilters {
  /** 起点（ヒートマップの最初の週）'YYYY-MM-DD'。未設定なら今週の月曜 */
  origin: string | null
  /** ヒートマップの値：課題数／予定時間 */
  metric: Metric
  /** たたんだメンバー */
  collapsed: string[]
  /** 左メニューに登録していないプロジェクトの課題も数える */
  external?: boolean
}

interface UiState {
  screen: Screen
  /** 左メニューをたたんだ状態 */
  rail: boolean
  /** 画面の明るさ（各PCに保存） */
  theme: 'light' | 'dark'
  /** アクセントカラー（選択・ボタン・リンク・今日の線。状態やバーの色は変えない。各PCに保存） */
  accent: Accent
  setAccent: (a: Accent) => void
  /** テーマ（画面の雰囲気。標準以外はテーマの色を使い、アクセントカラーは使わない。各PCに保存） */
  look: Look
  setLook: (l: Look) => void
  /** 表示の設定を初期値に戻す（保存した表示・人・左メニューのプロジェクトはそのまま） */
  resetDisplay: () => void
  /** 予実の表示モード（上下2段／重ね表示） */
  overlay: boolean
  /** スケジュールの気づき：期日が今日から何週以内のマイルストーンを「近い」とするか（予定なし・担当なしを知らせる範囲） */
  nearWeeks: number
  setNearWeeks: (w: number) => void
  /** 滞留とみなす超過営業日数（左メニューでプロジェクト名を赤くする基準） */
  stallDays: number
  setStallDays: (d: number) => void
  /** 先行→後続の連動：'all'＝すべて同じ量動かす、'push'＝余裕を保ち衝突する後続だけ押し出す */
  cascadeMode: 'all' | 'push'
  setCascadeMode: (m: 'all' | 'push') => void
  /** 人の画面の表示設定（人ごと） */
  personPrefs: Record<string, PersonPrefs>
  setPersonPrefs: (name: string, p: Partial<PersonPrefs>) => void
  /** 見込みバーを表示する */
  forecast: boolean
  /** ツリー維持／フラット表示 */
  flat: boolean
  /** 選択中の保存した表示 */
  view: string | null
  /** 保存した表示（左メニュー） */
  views: SavedView[]
  filters: Filters
  /** 表に出す列（「保存した表示」に含める予定） */
  columns: ColId[]
  /** 件名列の幅（表とガントの境目のドラッグで変える） */
  nameWidth: number
  /** 左のメニューの幅（ドラッグで変える） */
  sideWidth: number
  /** 画面全体の倍率（Shift＋ホイール・⌘＋／⌘－／⌘0。各PCに保存） */
  uiZoom: number
  setUiZoom: (z: number) => void
  setSideWidth: (w: number) => void
  /** 表をたたんでキーと件名だけにする */
  folded: boolean
  /** プロジェクト横断の「人」に出す人（自分のほかに、気にかけている人） */
  people: string[]
  addPerson: (name: string) => void
  removePerson: (name: string) => void
  /** 人パネルの出し方（リスト／ガント） */
  personView: 'list' | 'gantt'
  setPersonView: (v: 'list' | 'gantt') => void
  gantt: Record<string, GanttPrefs>
  members: MembersPrefs
  /** Excel出力で足す列（次回も使う） */
  excelCols: ExtraCol[]
  toggleExcelCol: (c: ExtraCol) => void
  setMembers: (p: Partial<MembersPrefs>) => void
  plan: PlanPrefs
  setPlan: (p: Partial<PlanPrefs>) => void
  setScreen: (s: Screen) => void
  toggleRail: () => void
  toggleTheme: () => void
  setOverlay: (v: boolean) => void
  setForecast: (v: boolean) => void
  setFlat: (v: boolean) => void
  removeFilter: (id: FilterId) => void
  /** 条件を変える（保存した表示からは外れる） */
  setFilters: (p: Partial<Filters>) => void
  /** 今の表示を名前を付けて保存（同じ名前は上書き）。zoom は今のプロジェクトの表示単位 */
  saveView: (name: string, zoom: Zoom, projectKey: string) => void
  /** メンバー画面の今の条件（プロジェクト・状態・課題数／予定時間）を保存 */
  saveMembersView: (name: string) => void
  /** 大線表の今の表示を保存（projectKey があれば個別プロジェクト大線表、なければ全プロジェクト大線表） */
  savePlanView: (name: string, projectKey?: string) => void
  /** 保存した表示に切り替える。表示単位は渡したプロジェクトに当てる */
  applyView: (name: string, projectKey: string | null) => void
  removeView: (name: string) => void
  toggleColumn: (id: ColId) => void
  setNameWidth: (w: number) => void
  setFolded: (v: boolean) => void
  setGantt: (projectKey: string, p: Partial<GanttPrefs>) => void
  /** まとめ方を変える（保存した表示からは外れる） */
  setGroup: (projectKey: string, group: string[]) => void
  toggleCollapsed: (projectKey: string, id: string) => void
}

export const DEFAULT_GANTT: GanttPrefs = { origin: null, zoom: 'week', collapsed: [] }

/** 初期条件：デモではモックと同じ条件、Backlogにつないだときは条件なし */
/** 画面が見ているプロジェクト（ガント・大線表）。なければ null */
const keyOf = (s: Screen): string | null => (s.kind === 'gantt' || s.kind === 'plan' ? s.projectKey || null : null)
/** 今の検索条件を、そのプロジェクトの設定にしまう */
const stash = (s: UiState, key: string): Record<string, GanttPrefs> => ({ ...s.gantt, [key]: { ...DEFAULT_GANTT, ...s.gantt[key], filters: s.filters, view: s.view } })

/** アクセントカラーの候補（theme.css の data-accent） */
export const ACCENTS = [
  { id: 'blue', label: '青' }, { id: 'indigo', label: '藍' }, { id: 'green', label: '緑' },
  { id: 'purple', label: '紫' }, { id: 'orange', label: '橙' }, { id: 'ink', label: '墨' }
] as const
export type Accent = (typeof ACCENTS)[number]['id']

/** テーマの候補（themes.css の data-look。UIスタイルの名前を説明に添える） */
export const LOOKS = [
  { id: 'std', label: '標準', note: 'すっきりした今までの見た目' },
  { id: 'pop', label: 'ポップ', note: 'ネオブルータリズム：太い枠と影、はっきりした色' },
  { id: 'clay', label: 'クレイ', note: 'クレイモーフィズム：ぷっくり丸い、やわらかい色' },
  { id: 'glass', label: 'グラス', note: 'グラスモーフィズム：オーロラの上のすりガラス' },
  { id: 'forest', label: 'フォレスト', note: 'ナチュラル：森の緑と生成りの紙' },
  { id: 'ocean', label: 'オーシャン', note: 'マリン：澄んだ青と白、さわやか' },
  { id: 'silver', label: 'シルバー', note: 'メタリック：銀の金属の質感' }
] as const
export type Look = (typeof LOOKS)[number]['id']

/** 「表示の設定を初期値に戻す」で戻すもの。保存した表示・人（左メニュー）は残す */
const RESET_KEYS = ['rail', 'theme', 'accent', 'look', 'uiZoom', 'overlay', 'forecast', 'flat', 'columns', 'nameWidth', 'sideWidth', 'folded', 'personView', 'gantt', 'members', 'excelCols', 'plan', 'nearWeeks', 'stallDays', 'cascadeMode', 'personPrefs'] as const
const pick = <T extends object, K extends keyof T>(o: T, keys: readonly K[]): Pick<T, K> => Object.fromEntries(keys.map(k => [k, o[k]])) as Pick<T, K>

/** 初めて開くプロジェクトの条件：完了以外（未対応・処理中・処理済み） */
const FIRST_FILTERS: Filters = { ...NO_FILTERS, statuses: ['未対応', '処理中', '処理済み'] }

const DEMO_FILTERS: Filters = {
  ...NO_FILTERS,
  assignees: ['佐藤 健', '田中 翔', '鈴木 美咲', '高橋 由衣'],
  statuses: ['未対応', '処理中', '処理済み'],
  doneThisWeek: true,
  sort: { key: 'due', asc: true }
}
/** デモの保存した表示（モックの左メニューと同じ3つ） */
const demoView = (name: string, filters: Partial<Filters>): SavedView => ({ name, filters: { ...NO_FILTERS, ...filters }, flat: false, forecast: true, overlay: false, columns: DEFAULT_COLUMNS, zoom: 'week' })
const DEMO_VIEWS: SavedView[] = [
  demoView('自分の担当', { assignees: ['自分'], statuses: ['未対応', '処理中', '処理済み'] }),
  { ...demoView('設計フェーズ', {}), filters: DEMO_FILTERS },
  demoView('未着手のみ', { statuses: ['未対応'], sort: { key: 'start', asc: true } })
]

/** メンバー画面の初期条件（デモではモック members と同じ、Backlogにつないだときは条件なし） */
const MEMBERS_PREFS: MembersPrefs = DEMO
  ? { origin: null, metric: 'count', projects: ['KAN', 'SAL', 'MOB'], statuses: ['未対応', '処理中', '処理済み'], collapsed: [] }
  : { origin: null, metric: 'count', projects: null, statuses: null, collapsed: [] }

export const useUi = create<UiState>()(
  persist(
    (set, _get, api) => ({
      // Backlogにつないだときの最初のプロジェクトは、画面側で先頭のプロジェクトにする
      screen: { kind: 'gantt', projectKey: DEMO ? 'KAN' : '' },
      rail: false,
      theme: 'light',
      accent: 'blue',
      setAccent: accent => set({ accent }),
      look: 'std',
      setLook: look => set({ look }),
      resetDisplay: () => set(s => ({ ...pick(api.getInitialState(), RESET_KEYS), screen: s.screen, filters: DEMO ? DEMO_FILTERS : FIRST_FILTERS, view: null })),
      overlay: false,
      nearWeeks: NEAR_WEEKS,
      setNearWeeks: w => set({ nearWeeks: clampWeeks(w) }),
      stallDays: STALL_DAYS,
      setStallDays: d => set({ stallDays: clampStallDays(d) }),
      cascadeMode: 'all',
      setCascadeMode: cascadeMode => set({ cascadeMode }),
      personPrefs: {},
      setPersonPrefs: (name, p) => set(s => ({ personPrefs: { ...(s.personPrefs ?? {}), [name]: { ...(s.personPrefs?.[name] ?? {}), ...p } } })),
      // 既定は「予定と実績のみ」（見込みは必要なときに出す）
      forecast: false,
      flat: false,
      view: DEMO ? '設計フェーズ' : null,
      views: DEMO ? DEMO_VIEWS : [],
      filters: DEMO ? DEMO_FILTERS : FIRST_FILTERS,
      columns: DEFAULT_COLUMNS,
      nameWidth: NAME_W,
      sideWidth: SIDE_W,
      uiZoom: 1,
      setUiZoom: uiZoom => set({ uiZoom }),
      setSideWidth: w => set({ sideWidth: Math.round(Math.min(SIDE_MAX, Math.max(SIDE_MIN, w))) }),
      folded: false,
      personView: 'list',
      people: [],
      addPerson: name => set(s => (s.people.includes(name) ? {} : { people: [...s.people, name] })),
      removePerson: name => set(s => ({ people: s.people.filter(x => x !== name) })),
      setPersonView: personView => set({ personView }),
      gantt: (DEMO ? { KAN: { ...DEFAULT_GANTT, collapsed: ['KAN-30'] } } : {}) as Record<string, GanttPrefs>,
      members: MEMBERS_PREFS,
      excelCols: ['assignee', 'plan'],
      toggleExcelCol: c => set(s => ({ excelCols: s.excelCols.includes(c) ? s.excelCols.filter(x => x !== c) : [...s.excelCols, c] })),
      // 条件（プロジェクト・状態・数え方）を変えたら、保存した表示からは外れる
      setMembers: p => set(s => ({ members: { ...MEMBERS_PREFS, ...s.members, ...p }, view: 'projects' in p || 'statuses' in p || 'metric' in p || 'external' in p ? null : s.view })),
      plan: DEFAULT_PLAN,
      // 大線表の表示を変えたら、選んでいた大線表の保存した表示からは外れる
      setPlan: p => set(s => ({ plan: { ...DEFAULT_PLAN, ...s.plan, ...p }, ...(s.views.find(v => v.name === s.view)?.screen === 'planAll' && !('open' in p && Object.keys(p).length === 1) ? { view: null } : {}) })),
      // 検索条件はプロジェクトごとに覚える：離れるプロジェクトに今の条件をしまい、開くプロジェクトの条件を出す
      // （初めて開くプロジェクトは完了以外。保存した表示を選ぶと、そのプロジェクトの条件はそれで上書き）
      setScreen: screen =>
        set(s => {
          const from = keyOf(s.screen), to = keyOf(screen)
          if (from === to || !to) return { screen, ...(from && from !== to ? { gantt: stash(s, from) } : {}) }
          const gantt = from ? stash(s, from) : s.gantt
          const m = gantt[to]
          return { screen, gantt, filters: m?.filters ? { ...NO_FILTERS, ...m.filters } : FIRST_FILTERS, view: m?.filters ? (m.view ?? null) : null }
        }),
      toggleRail: () => set(s => ({ rail: !s.rail })),
      toggleTheme: () => set(s => ({ theme: s.theme === 'dark' ? 'light' : 'dark' })),
      setOverlay: overlay => set({ overlay }),
      setForecast: forecast => set({ forecast }),
      setFlat: flat => set({ flat }),
      removeFilter: id => set(s => ({ view: null, filters: withoutFilter(s.filters, id) })),
      setFilters: p => set(s => ({ view: null, filters: { ...s.filters, ...p } })),
      saveView: (name, zoom, projectKey) =>
        set(s => {
          const v: SavedView = { name, filters: s.filters, flat: s.flat, forecast: s.forecast, overlay: s.overlay, columns: s.columns, zoom, projectKey, group: s.gantt[projectKey]?.group }
          const i = s.views.findIndex(x => x.name === name)
          return { view: name, views: i >= 0 ? s.views.map((x, j) => (j === i ? v : x)) : [...s.views, v] }
        }),
      saveMembersView: name =>
        set(s => {
          const { projects, statuses, metric, external } = s.members
          const v: SavedView = { name, filters: s.filters, flat: s.flat, forecast: s.forecast, overlay: s.overlay, columns: s.columns, zoom: 'week', screen: 'members', members: { projects, statuses, metric, external } }
          const i = s.views.findIndex(x => x.name === name)
          return { view: name, views: i >= 0 ? s.views.map((x, j) => (j === i ? v : x)) : [...s.views, v] }
        }),
      savePlanView: (name, projectKey) =>
        set(s => {
          const pl = { ...DEFAULT_PLAN, ...s.plan }
          const { projects, from, to, unit, zig } = pl
          const v: SavedView = projectKey
            ? { name, projectKey, filters: pl.filters?.[projectKey] ?? NO_FILTERS, flat: false, forecast: s.forecast, overlay: s.overlay, columns: s.columns, zoom: 'week', group: s.gantt[projectKey]?.group, screen: 'plan', plan: { projects: null, from, to, unit, zig } }
            : { name, filters: s.filters, flat: s.flat, forecast: s.forecast, overlay: s.overlay, columns: s.columns, zoom: 'week', screen: 'planAll', plan: { projects, from, to, unit, zig } }
          const i = s.views.findIndex(x => x.name === name)
          return { view: name, views: i >= 0 ? s.views.map((x, j) => (j === i ? v : x)) : [...s.views, v] }
        }),
      applyView: (name, projectKey) =>
        set(s => {
          const v = s.views.find(x => x.name === name)
          if (!v) return {}
          if (v.screen === 'members') return { view: name, members: { ...MEMBERS_PREFS, ...s.members, ...v.members } }
          if (v.screen === 'planAll') return { view: name, plan: { ...DEFAULT_PLAN, ...s.plan, ...v.plan } }
          if (v.screen === 'plan') {
            const pk = v.projectKey ?? projectKey
            const pl = { ...DEFAULT_PLAN, ...s.plan, ...(v.plan ? { from: v.plan.from, to: v.plan.to, unit: v.plan.unit, zig: v.plan.zig } : {}) }
            const filters = pk ? { ...(pl.filters ?? {}), [pk]: { ...NO_FILTERS, ...v.filters } } : pl.filters
            // まとめ方は、未設定で保存した表示なら既定に戻す
            const gantt = pk ? { ...s.gantt, [pk]: { ...DEFAULT_GANTT, ...s.gantt[pk], group: v.group } } : s.gantt
            return { view: name, plan: { ...pl, filters }, gantt }
          }
          // まとめ方は保存したプロジェクトでだけ当てる（属性がプロジェクトごとのため）
          const gantt = projectKey ? { ...s.gantt, [projectKey]: { ...DEFAULT_GANTT, ...s.gantt[projectKey], zoom: v.zoom, ...(!v.projectKey || v.projectKey === projectKey ? { group: v.group } : {}) } } : s.gantt
          // マイルストーンはプロジェクトごとのものなので、保存したプロジェクト以外では外す
          const filters = { ...NO_FILTERS, ...v.filters, ...(v.projectKey && v.projectKey !== projectKey ? { milestones: null, attrs: null } : {}) }
          return { view: name, filters, flat: v.flat, forecast: v.forecast, overlay: v.overlay, columns: v.columns, gantt: projectKey ? { ...gantt, [projectKey]: { ...gantt[projectKey], filters, view: name } } : gantt }
        }),
      removeView: name => set(s => ({ views: s.views.filter(x => x.name !== name), view: s.view === name ? null : s.view })),
      // 列を出し入れしたら表は開く（たたんだままだと変化が見えないため）
      toggleColumn: id => set(s => ({ folded: false, columns: s.columns.includes(id) ? s.columns.filter(c => c !== id) : [...s.columns, id] })),
      setNameWidth: w => set({ nameWidth: Math.round(Math.min(NAME_MAX, Math.max(NAME_MIN, w))) }),
      setFolded: folded => set({ folded }),
      setGantt: (key, p) => set(s => ({ gantt: { ...s.gantt, [key]: { ...DEFAULT_GANTT, ...s.gantt[key], ...p } } })),
      setGroup: (key, group) => set(s => ({ view: null, gantt: { ...s.gantt, [key]: { ...DEFAULT_GANTT, ...s.gantt[key], group } } })),
      toggleCollapsed: (key, id) =>
        set(s => {
          const cur = { ...DEFAULT_GANTT, ...s.gantt[key] }
          const collapsed = cur.collapsed.includes(id) ? cur.collapsed.filter(x => x !== id) : [...cur.collapsed, id]
          return { gantt: { ...s.gantt, [key]: { ...cur, collapsed } } }
        })
    }),
    // デモで触った表示はBacklog接続時の表示と分けて保存する
    // UI_MIN_VERSION より古い保存値は移せない（設定の読み込みもこの版で判断する）
    // 3→4：課題キーの列を既定で出さなくしたので、今の表示と保存した表示からも外す。それより古い保存値は捨てて初期値から
    {
      name: DEMO ? 'bpm-ui' : 'bpm-ui-live',
      version: 4,
      migrate: (old, v) => {
        if (v < UI_MIN_VERSION || !old) return {} as UiState
        const s = old as UiState
        const noKey = (c: ColId[] | undefined) => (c ?? []).filter(x => x !== 'key')
        return { ...s, columns: noKey(s.columns), views: (s.views ?? []).map(x => ({ ...x, columns: noKey(x.columns) })) } as UiState
      }
    }
  )
)
