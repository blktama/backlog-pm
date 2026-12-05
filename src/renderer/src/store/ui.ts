// 表示設定の状態。各自のPCに保存し、次回起動時に復元する（共有データはBacklog側に置く）
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { Zoom } from '../lib/timeline.ts'
import type { Filters } from '../lib/tree.ts'
import type { LoadFilters, Metric } from '../lib/load.ts'
import { DEFAULT_COLUMNS, NAME_MAX, NAME_MIN, NAME_W, type ColId } from '../lib/columns.ts'
import { DEMO } from './mode.ts'
import type { ExtraCol } from '../lib/report.ts'

export type Screen = { kind: 'gantt'; projectKey: string } | { kind: 'members' } | { kind: 'settings' }

/** プロジェクトごとのガント表示（起点・ズームは画面ごとに記憶） */
export interface GanttPrefs {
  /** 起点（左端の日付）'YYYY-MM-DD'。未設定なら今週の月曜 */
  origin: string | null
  zoom: Zoom
  /** たたんだ親課題のキーとマイルストーン行のID */
  collapsed: string[]
}

export type FilterId = 'assignee' | 'status' | 'sort'

/** メンバー画面の表示（起点は画面ごとに記憶） */
export interface MembersPrefs extends LoadFilters {
  /** 起点（ヒートマップの最初の週）'YYYY-MM-DD'。未設定なら今週の月曜 */
  origin: string | null
  /** ヒートマップの値：課題数／予定時間 */
  metric: Metric
  /** たたんだメンバー */
  collapsed: string[]
}

interface UiState {
  screen: Screen
  /** 左メニューをたたんだ状態 */
  rail: boolean
  /** 予実の表示モード（上下2段／重ね表示） */
  overlay: boolean
  /** 見込みバーを表示する */
  forecast: boolean
  /** ツリー維持／フラット表示 */
  flat: boolean
  /** 選択中の保存した表示 */
  view: string | null
  filters: Filters
  /** 表に出す列（「保存した表示」に含める予定） */
  columns: ColId[]
  /** 件名列の幅（表とガントの境目のドラッグで変える） */
  nameWidth: number
  /** 表をたたんでキーと件名だけにする */
  folded: boolean
  gantt: Record<string, GanttPrefs>
  members: MembersPrefs
  /** Excel出力で足す列（次回も使う） */
  excelCols: ExtraCol[]
  toggleExcelCol: (c: ExtraCol) => void
  setMembers: (p: Partial<MembersPrefs>) => void
  setScreen: (s: Screen) => void
  toggleRail: () => void
  setOverlay: (v: boolean) => void
  setForecast: (v: boolean) => void
  setFlat: (v: boolean) => void
  removeFilter: (id: FilterId) => void
  toggleColumn: (id: ColId) => void
  setNameWidth: (w: number) => void
  setFolded: (v: boolean) => void
  setGantt: (projectKey: string, p: Partial<GanttPrefs>) => void
  toggleCollapsed: (projectKey: string, id: string) => void
}

export const DEFAULT_GANTT: GanttPrefs = { origin: null, zoom: 'week', collapsed: [] }

/** 初期条件：デモではモックと同じ条件、Backlogにつないだときは条件なし */
const NO_FILTERS: Filters = { assignees: null, statuses: null, doneThisWeek: false, sort: null }
const DEMO_FILTERS: Filters = {
  assignees: ['佐藤 健', '田中 翔', '鈴木 美咲', '高橋 由衣'],
  statuses: ['未対応', '処理中', '処理済み'],
  doneThisWeek: true,
  sort: { key: 'due', asc: true }
}

/** メンバー画面の初期条件（デモではモック members と同じ、Backlogにつないだときは条件なし） */
const MEMBERS_PREFS: MembersPrefs = DEMO
  ? { origin: null, metric: 'count', projects: ['KAN', 'SAL', 'MOB'], statuses: ['未対応', '処理中', '処理済み'], collapsed: [] }
  : { origin: null, metric: 'count', projects: null, statuses: null, collapsed: [] }

export const useUi = create<UiState>()(
  persist(
    set => ({
      // Backlogにつないだときの最初のプロジェクトは、画面側で先頭のプロジェクトにする
      screen: { kind: 'gantt', projectKey: DEMO ? 'KAN' : '' },
      rail: false,
      overlay: false,
      forecast: true,
      flat: false,
      view: DEMO ? '設計フェーズ' : null,
      filters: DEMO ? DEMO_FILTERS : NO_FILTERS,
      columns: DEFAULT_COLUMNS,
      nameWidth: NAME_W,
      folded: false,
      gantt: (DEMO ? { KAN: { ...DEFAULT_GANTT, collapsed: ['KAN-30'] } } : {}) as Record<string, GanttPrefs>,
      members: MEMBERS_PREFS,
      excelCols: ['assignee', 'plan'],
      toggleExcelCol: c => set(s => ({ excelCols: s.excelCols.includes(c) ? s.excelCols.filter(x => x !== c) : [...s.excelCols, c] })),
      setMembers: p => set(s => ({ members: { ...MEMBERS_PREFS, ...s.members, ...p } })),
      setScreen: screen => set({ screen }),
      toggleRail: () => set(s => ({ rail: !s.rail })),
      setOverlay: overlay => set({ overlay }),
      setForecast: forecast => set({ forecast }),
      setFlat: flat => set({ flat }),
      removeFilter: id =>
        set(s => ({
          filters:
            id === 'assignee' ? { ...s.filters, assignees: null }
            : id === 'status' ? { ...s.filters, statuses: null, doneThisWeek: false }
            : { ...s.filters, sort: null }
        })),
      // 列を出し入れしたら表は開く（たたんだままだと変化が見えないため）
      toggleColumn: id => set(s => ({ folded: false, columns: s.columns.includes(id) ? s.columns.filter(c => c !== id) : [...s.columns, id] })),
      setNameWidth: w => set({ nameWidth: Math.round(Math.min(NAME_MAX, Math.max(NAME_MIN, w))) }),
      setFolded: folded => set({ folded }),
      setGantt: (key, p) => set(s => ({ gantt: { ...s.gantt, [key]: { ...DEFAULT_GANTT, ...s.gantt[key], ...p } } })),
      toggleCollapsed: (key, id) =>
        set(s => {
          const cur = { ...DEFAULT_GANTT, ...s.gantt[key] }
          const collapsed = cur.collapsed.includes(id) ? cur.collapsed.filter(x => x !== id) : [...cur.collapsed, id]
          return { gantt: { ...s.gantt, [key]: { ...cur, collapsed } } }
        })
    }),
    // 版を上げたときは古い保存値を捨てて初期値から始める。デモで触った表示はBacklog接続時の表示と分けて保存する
    { name: DEMO ? 'bpm-ui' : 'bpm-ui-live', version: 3, migrate: () => ({}) as UiState }
  )
)
