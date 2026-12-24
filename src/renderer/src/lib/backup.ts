// 設定の書き出し・読み込み（別のパソコンと設定をそろえる）。
// 左メニュー・人・保存した表示・プロジェクトごとの表示設定などを1つのJSONにする。APIキーは入れない（OSの暗号化で各PCにしかしまえないため）
import type { Space } from '../../../shared/bridge.ts'

export const BACKUP_APP = 'backlog-pm'
const FORMAT = 1
/** 読み込むファイルの大きさの上限（バイト。書き出しの上限 8M 文字が日本語でも収まるよう大きめ） */
export const BACKUP_MAX = 32 * 1024 * 1024

/** localStorage に zustand persist がしまう形 */
export interface Stored { state: Record<string, unknown>; version: number }

export interface Backup {
  app: typeof BACKUP_APP
  kind: 'settings'
  format: number
  /** デモで書き出したファイル（Backlog接続では読み込まない） */
  demo?: boolean
  appVersion?: string
  exportedAt: string
  /** 書き出したPCで接続していたスペース（APIキーは無し） */
  spaces: { origin: string; host: string }[]
  settings: Stored
  ui: Stored
  /** AI相談の設定（週の稼働時間・個人別稼働時間・件名送信）。古いバックアップには無い */
  ai?: Stored
}

/** このPCでだけ持つ画面の状態（読み込んでも置き換えない） */
export const LOCAL_UI = ['theme', 'accent', 'look', 'uiZoom', 'rail', 'sideWidth', 'screen'] as const
/** 書き出さない設定（読み込み待ちのスペースはそのPCだけのもの） */
const LOCAL_SETTINGS = ['waiting'] as const
/** AI相談のこのPCだけの状態（パネル開閉・幅） */
const LOCAL_AI = ['open', 'width'] as const

const omit = (o: Record<string, unknown>, keys: readonly string[]) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)))

export function buildBackup(spaces: Space[], settings: Stored, ui: Stored, appVersion: string | undefined, demo: boolean, now = new Date(), ai?: Stored): Backup {
  return {
    app: BACKUP_APP,
    kind: 'settings',
    format: FORMAT,
    demo,
    appVersion,
    exportedAt: now.toISOString(),
    spaces: spaces.map(s => ({ origin: s.origin, host: s.host })),
    settings: { state: omit(settings.state, LOCAL_SETTINGS), version: settings.version },
    ui: { state: omit(ui.state, LOCAL_UI), version: ui.version },
    ...(ai ? { ai: { state: omit(ai.state, LOCAL_AI), version: ai.version } } : {})
  }
}

/** Backlogのスペースのorigin（https のBacklogのドメインだけ） */
const ORIGIN = /^https:\/\/[a-z0-9][a-z0-9-]*\.(backlog\.jp|backlog\.com|backlogtool\.com)$/

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isStored = (v: unknown): v is Stored => isObj(v) && isObj(v.state) && typeof v.version === 'number'

/** 読み込む側（このアプリ）の保存形式：版と、初期値（値の型を確かめるのに使う） */
export interface Expect {
  demo: boolean
  settings: { version: number; init: Record<string, unknown> }
  /** minVersion より古い版は移行できない（persist の migrate が捨ててしまう） */
  ui: { version: number; minVersion: number; init: Record<string, unknown> }
  ai?: { version: number; init: Record<string, unknown> }
}

/** 初期値にあるキーは、同じ種類の値（配列・オブジェクト・文字・数・真偽）でなければだめ（null も不可）。初期値が null のキーは問わない */
const kindOf = (v: unknown) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v)
function shapeOk(state: Record<string, unknown>, init: Record<string, unknown>): boolean {
  return Object.entries(state).every(([k, v]) => {
    if (!(k in init) || typeof init[k] === 'function' || init[k] === null || init[k] === undefined) return true
    return kindOf(v) === kindOf(init[k])
  })
}

/** 読み込んだファイルを確かめる。だめなら理由の文 */
export function parseBackup(text: string, ex: Expect): Backup | string {
  if (text.length > BACKUP_MAX) return 'ファイルが大きすぎます'
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {
    return 'Backlog PM の設定ファイルではありません'
  }
  if (!isObj(v) || v.app !== BACKUP_APP || v.kind !== 'settings') return 'Backlog PM の設定ファイルではありません'
  if (typeof v.format !== 'number' || v.format > FORMAT) return 'このファイルは新しい版の Backlog PM で書き出されています。アプリを更新してから読み込んでください'
  if (!isStored(v.settings) || !isStored(v.ui) || !Array.isArray(v.spaces)) return '設定ファイルが壊れています'
  if (!!v.demo !== ex.demo) return ex.demo ? 'Backlogに接続したアプリで書き出したファイルは、デモでは読み込めません' : 'デモで書き出したファイルは読み込めません'
  // 保存形式の版：新しすぎれば更新を、古すぎれば書き出し直しを頼む（合わないまま読むと設定が消えるため）
  const newer = 'このファイルは新しい版の Backlog PM で書き出されています。アプリを更新してから読み込んでください'
  const older = 'このファイルは古い版の Backlog PM で書き出されています。書き出したパソコンのアプリを更新して、書き出し直してください'
  if (v.settings.version > ex.settings.version || v.ui.version > ex.ui.version) return newer
  if (v.settings.version < ex.settings.version || v.ui.version < ex.ui.minVersion) return older
  if (!shapeOk(v.settings.state, ex.settings.init) || !shapeOk(v.ui.state, ex.ui.init)) return '設定ファイルが壊れています'
  if (v.ai !== undefined) {
    if (!isStored(v.ai) || !Number.isSafeInteger(v.ai.version) || v.ai.version < 0) return '設定ファイルが壊れています'
    if (ex.ai) {
      if (v.ai.version > ex.ai.version) return newer
      if (v.ai.version < ex.ai.version) return older
      if (!shapeOk(v.ai.state, ex.ai.init)) return '設定ファイルが壊れています'
    }
  }
  const spaces = v.spaces.filter((s): s is { origin: string; host: string } => isObj(s) && typeof s.origin === 'string' && ORIGIN.test(s.origin))
    .map(s => ({ origin: s.origin, host: new URL(s.origin).host }))
  return { ...(v as unknown as Backup), spaces }
}

const validHours = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 1 && value <= 168

function validMemberCapacity(value: unknown): value is Record<string, number> {
  if (!isObj(value)) return false
  const proto = Object.getPrototypeOf(value)
  return (proto === Object.prototype || proto === null) && Object.values(value).every(validHours)
}

/** ファイルから取り込めるAI相談の設定 */
function aiPrefs(state: Record<string, unknown>): Record<string, unknown> {
  const { capacity, memberCapacity, sendSummary } = state
  const valid: Record<string, unknown> = {}
  if (capacity === null || validHours(capacity)) valid.capacity = capacity
  if (validMemberCapacity(memberCapacity)) valid.memberCapacity = memberCapacity
  if (typeof sendSummary === 'boolean') valid.sendSummary = sendSummary
  return valid
}

/** 今の設定に読み込んだ設定を重ねる。スペースごとの設定は、ファイルに無いスペースの分だけ今のものを残す */
export function mergeBackup(b: Backup, cur: { settings: Stored | null; ui: Stored | null; ai?: Stored | null }, connected: string[]): { settings: Stored; ui: Stored; ai?: Stored } {
  const inFile = new Set(b.spaces.map(s => s.origin))
  const keepOther = (o: unknown, own: (k: string) => string) =>
    isObj(o) ? Object.fromEntries(Object.entries(o).filter(([k]) => !inFile.has(own(k)))) : {}
  const cs = cur.settings?.state ?? {}
  const fs = b.settings.state
  const settings: Stored = {
    version: b.settings.version,
    state: {
      ...fs,
      picked: { ...keepOther(cs.picked, k => k), ...(isObj(fs.picked) ? fs.picked : {}) },
      maps: { ...keepOther(cs.maps, k => k.slice(0, k.lastIndexOf('|'))), ...(isObj(fs.maps) ? fs.maps : {}) },
      // まだAPIキーを入れていないスペース
      waiting: b.spaces.filter(s => !connected.includes(s.origin))
    }
  }
  const cu = cur.ui?.state ?? {}
  const local = Object.fromEntries(LOCAL_UI.filter(k => k in cu).map(k => [k, cu[k]]))
  // 読み込んだあとは設定画面を開く（APIキーを入れるスペースがあればそこに出る）
  const ui: Stored = { version: b.ui.version, state: { ...b.ui.state, ...local, screen: { kind: 'settings' } } }
  let ai: Stored | undefined
  if (b.ai && isStored(b.ai)) {
    const ca = cur.ai?.state ?? {}
    const localAi = Object.fromEntries(LOCAL_AI.filter(k => k in ca).map(k => [k, ca[k]]))
    ai = { version: b.ai.version, state: { ...aiPrefs(ca), ...aiPrefs(b.ai.state), ...localAi } }
  }
  return { settings, ui, ...(ai ? { ai } : {}) }
}

export function backupFileName(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `BacklogPM設定_${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}`
}
