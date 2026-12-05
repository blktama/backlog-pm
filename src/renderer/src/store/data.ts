// 画面が使うデータの入口。Backlogから取得し、変更はBacklogへ書き込む（デモのときはデモデータ）
import { create } from 'zustand'
import { toDay, localToday } from '../lib/date.ts'
import type { DateChange } from '../lib/shift.ts'
import type { Issue, Milestone, Project } from '../lib/types.ts'
import {
  datePatch, mergeIssues, PROJECT_COLORS, resolveMap, sinceDate, toIssue, toMilestones, ymd,
  type BCustomField, type BIssue, type BProject, type BUser, type BVersion, type FieldMap
} from '../lib/backlog.ts'
import type { ApiError, Query, Space } from '../../../shared/bridge.ts'
import { BROKEN, DEMO, SIM } from './mode.ts'
import { mapKey, useSettings, type PickedProject } from './settings.ts'
import { DEMO_ALL_PROJECTS, DEMO_FIELDS, DEMO_ISSUES, DEMO_MEMBERS, DEMO_MILESTONES, DEMO_PROJECTS, DEMO_SPACE, DEMO_TODAY, DEMO_USERS, DEMO_VIEWS } from '../demo/data.ts'

export { DEMO }

/** 今日（デモではモックと同じ日に固定） */
export const today = DEMO ? toDay(DEMO_TODAY) : localToday()

/** 日付が変わっていれば読み込み直す（開いたまま翌日になったとき）。書き込み中は待つ */
export function reloadIfNewDay(): void {
  if (!DEMO && localToday() !== today && !get().save?.running) location.reload()
}

/** プロジェクトごとの読み込み状態 */
export interface ProjectLoad {
  /** loading：初めての読み込み中（スケルトン）、ok：表示できる、error：表示できる内容がない */
  state: 'loading' | 'ok' | 'error'
  /** 再取得中（更新ボタンのアイコンを回す） */
  busy?: boolean
  /** state が ok のときは「再取得に失敗した（前回の内容を表示中）」 */
  error?: ApiError
  /** 最後に取得できた時刻 */
  fetchedAt?: number
  /** カスタム属性（設定画面の対応付けの選択肢） */
  fields?: BCustomField[]
  map?: FieldMap
}

/** 保存できなかった変更 */
export interface Failed { key: string; summary: string; error: ApiError; want: DateChange }
/** 保存の進み具合（保存中か、失敗が残っているときだけ） */
export interface SaveState { total: number; done: number; running: boolean; failed: Failed[] }

/** スペースの、参加しているプロジェクト（設定画面の一覧） */
export interface SpaceProjects { list: PickedProject[]; error?: ApiError }

interface DataState {
  /** 起動時の確認が終わった（スペースの有無が分かった） */
  ready: boolean
  spaces: Space[]
  /** スペースごとの参加プロジェクト */
  spaceProjects: Record<string, SpaceProjects>
  /** 表示するプロジェクト（左メニュー） */
  projects: Project[]
  milestones: Milestone[]
  issues: Issue[]
  /** プロジェクトごとの参加メンバー（名前） */
  users: Record<string, string[]>
  /** スペースのメンバー（メンバー画面の並び順） */
  members: string[]
  /** 保存した表示（左メニュー） */
  views: string[]
  load: Record<string, ProjectLoad>
  save: SaveState | null
  /** 日程を変える（画面にすぐ出して、Backlogへ順に書き込む） */
  writeDates: (changes: DateChange[]) => void
  retryFailed: () => void
  dismissFailed: () => void
}

const demoState = (): Partial<DataState> => ({
  ready: true,
  spaces: [{ origin: `https://${DEMO_SPACE.host}`, host: DEMO_SPACE.host, userId: 1, userName: DEMO_SPACE.me }],
  spaceProjects: { [`https://${DEMO_SPACE.host}`]: { list: DEMO_ALL_PROJECTS } },
  projects: DEMO_PROJECTS,
  milestones: DEMO_MILESTONES,
  issues: DEMO_ISSUES,
  users: DEMO_USERS,
  members: DEMO_MEMBERS,
  views: DEMO_VIEWS,
  load: Object.fromEntries(DEMO_PROJECTS.map(p => [p.key, { state: 'ok', fetchedAt: Date.now(), fields: DEMO_FIELDS[p.key], map: resolveMap(undefined, DEMO_FIELDS[p.key]) } satisfies ProjectLoad]))
})

export const useData = create<DataState>(() => ({
  ready: false,
  spaces: [],
  spaceProjects: {},
  projects: [],
  milestones: [],
  issues: [],
  users: {},
  members: [],
  views: [],
  load: {},
  save: null,
  writeDates: changes => writeDates(changes),
  retryFailed: () => {
    const f = useData.getState().save?.failed ?? []
    useData.setState({ save: null })
    if (f.length) writeDates(f.map(x => x.want))
  },
  dismissFailed: () => useData.setState(s => (s.save && !s.save.running ? { save: null } : {})),
  ...(DEMO ? demoState() : {})
}))

/** これまでの呼び方（課題だけ使う画面向け） */
export const useIssues = useData

const set = useData.setState
const get = useData.getState

// ───── Backlog API ─────
class ApiFail extends Error {
  constructor(readonly error: ApiError) {
    super(error.message)
  }
}

async function call<T>(origin: string, path: string, query?: Query, form?: Record<string, string>): Promise<T> {
  const r = await window.bpm!.api<T>(origin, form ? 'PATCH' : 'GET', path, query, form)
  if (!r.ok) throw new ApiFail(r.error)
  return r.data
}
/** 通信が切れて保存されなかった（聞き直したBacklogの今の課題を持つ） */
class NotSaved extends ApiFail {
  constructor(error: ApiError, readonly current: BIssue) {
    super(error)
  }
}
const asError = (e: unknown): ApiError => (e instanceof ApiFail ? e.error : { kind: 'other', message: String(e) })

/** 課題を全件（since があればその日以降に更新された分だけ）。100件ずつ */
async function fetchIssues(origin: string, projectId: number, since?: string): Promise<BIssue[]> {
  const out: BIssue[] = []
  for (let offset = 0; ; offset += 100) {
    const q: Query = { 'projectId': [projectId], count: 100, offset, sort: 'created', order: 'asc' }
    if (since) q.updatedSince = since
    const page = await call<BIssue[]>(origin, '/api/v2/issues', q)
    out.push(...page)
    if (page.length < 100) return out
  }
}

/** 課題ID→キー（親課題をキーで持つため。差分取得のときも前回の分を使う） */
const idMaps = new Map<string, Map<number, string>>()
/** 書き込み待ち・書き込み中の日付（再取得で古い値に戻らないよう、取得した課題に重ねる） */
const pending = new Map<string, DateChange>()
/** 書き込みが終わった日付と時刻（取得を始めた後に保存が終わった課題は、取得した古い値でなくこちらを使う） */
const saved = new Map<string, { change: DateChange; at: number }>()

const originOf = (p: Project) => get().spaces.find(s => s.host === p.host)?.origin ?? ''

/** プロジェクトを読み込む。diff：前回以降に更新された課題だけ（初回や対応付けが変わったときは全件） */
async function loadProject(p: Project, mode: 'full' | 'diff'): Promise<void> {
  const key = p.key, origin = originOf(p)
  const cur = get().load[key]
  const has = cur?.state === 'ok' && cur.fetchedAt != null
  set(s => ({ load: { ...s.load, [key]: has ? { ...cur, busy: true } : { state: 'loading' } } }))
  try {
    const started = Date.now()
    const [versions, fields, users] = await Promise.all([
      call<BVersion[]>(origin, `/api/v2/projects/${p.id}/versions`),
      call<BCustomField[]>(origin, `/api/v2/projects/${p.id}/customFields`),
      call<BUser[]>(origin, `/api/v2/projects/${p.id}/users`)
    ])
    const map = resolveMap(useSettings.getState().maps[mapKey(origin, p.id!)], fields)
    const sameMap = has && JSON.stringify(cur.map) === JSON.stringify(map)
    const since = mode === 'diff' && sameMap ? sinceDate(cur.fetchedAt!) : undefined
    const raws = await fetchIssues(origin, p.id!, since)
    const ids = since ? idMaps.get(key) ?? new Map<number, string>() : new Map<number, string>()
    for (const r of raws) ids.set(r.id, r.issueKey)
    idMaps.set(key, ids)
    const fresh = raws.map(r => overlay(toIssue(r, key, ids, map), started))
    set(s => {
      const mine = since ? mergeIssues(s.issues.filter(i => i.projectKey === key), fresh) : fresh
      const usersNext = { ...s.users, [key]: users.map(u => u.name) }
      return {
        issues: [...s.issues.filter(i => i.projectKey !== key), ...mine],
        milestones: [...s.milestones.filter(m => m.projectKey !== key), ...toMilestones(versions, key)],
        users: usersNext,
        members: unionMembers(s.projects, usersNext),
        load: { ...s.load, [key]: { state: 'ok', fetchedAt: started, fields, map } }
      }
    })
  } catch (e) {
    const error = asError(e)
    // 表示できる内容があって通信だけ失敗したときは、前回の内容を残す（編集はできない）
    const keep = has && (error.kind === 'net' || error.kind === 'limit')
    // 表示できないときは前回の課題も外す（メンバー画面で数えないように）
    set(s => (keep
      ? { load: { ...s.load, [key]: { ...cur, busy: false, error } } }
      : { load: { ...s.load, [key]: { state: 'error', error } }, issues: s.issues.filter(i => i.projectKey !== key), milestones: s.milestones.filter(m => m.projectKey !== key) }))
  }
}

/** 書き込み中の課題は、取得した値ではなく画面で変えた値を見せる */
function overlay(i: Issue, started: number): Issue {
  const s = saved.get(i.key)
  const w = pending.get(i.key) ?? (s && s.at >= started ? s.change : undefined)
  return w ? { ...i, start: w.start, due: w.due } : i
}

/** メンバー画面の並び：表示するプロジェクトの順に、参加メンバーを重ねて */
function unionMembers(projects: Project[], users: Record<string, string[]>): string[] {
  return [...new Set(projects.flatMap(p => users[p.key] ?? []))]
}

/** スペースの参加プロジェクトを取り、表示するプロジェクトを決める */
async function loadSpaces(): Promise<void> {
  const spaces = await window.bpm!.spaces()
  set({ spaces })
  const picked = useSettings.getState().picked
  const spaceProjects: Record<string, SpaceProjects> = {}
  await Promise.all(spaces.map(async s => {
    try {
      const list = await call<BProject[]>(s.origin, '/api/v2/projects', { archived: 'false' })
      spaceProjects[s.origin] = { list: list.map(p => ({ id: p.id, key: p.projectKey, name: p.name })) }
    } catch (e) {
      // 一覧を取れなければ、選んでいたもの（未設定なら今出しているもの）をそのまま使う
      const shown = get().projects.filter(p => p.host === s.host).map(p => ({ id: p.id!, key: p.key, name: p.name }))
      spaceProjects[s.origin] = { list: picked[s.origin] ?? shown, error: asError(e) }
    }
  }))
  const projects: Project[] = []
  const seen = new Set<string>()
  for (const s of spaces) {
    const sp = spaceProjects[s.origin]
    // 未設定のスペースは参加している全プロジェクト。設定済みでも、取得できたときは名前を新しくし、参加していないものは外す
    const base = picked[s.origin] ?? sp.list
    const list = sp.error ? base : base.flatMap(p => sp.list.filter(x => x.id === p.id))
    for (const p of list) {
      // 別のスペースに同じキーのプロジェクトがあれば、先のスペースのものだけ出す
      if (seen.has(p.key)) continue
      seen.add(p.key)
      projects.push({ key: p.key, name: p.name, id: p.id, host: s.host, color: PROJECT_COLORS[projects.length % PROJECT_COLORS.length] })
    }
  }
  const keys = new Set(projects.map(p => p.key))
  set(st => ({
    spaceProjects,
    projects,
    ready: true,
    issues: st.issues.filter(i => keys.has(i.projectKey)),
    milestones: st.milestones.filter(m => keys.has(m.projectKey)),
    load: Object.fromEntries(Object.entries(st.load).filter(([k]) => keys.has(k))),
    members: unionMembers(projects, st.users)
  }))
}

type Req = { mode: 'full' | 'diff'; only?: string }
let refreshing: Promise<void> | null = null
/** 実行中に頼まれた分（終わってから1回にまとめてやる） */
let queued: Req | null = null
let next: Promise<void> | null = null

function start(r: Req): Promise<void> {
  refreshing = (async () => {
    try {
      if (r.mode === 'full' || !get().ready) await loadSpaces()
      const ps = get().projects.filter(p => !r.only || p.key === r.only)
      await Promise.all(ps.map(p => loadProject(p, r.mode)))
    } finally {
      refreshing = null
    }
  })()
  return refreshing
}

/** 2つの頼みを、両方を満たす1つにまとめる（全件が勝つ。対象が違えば全プロジェクト） */
const mergeReq = (a: Req, b: Req): Req => ({ mode: a.mode === 'full' || b.mode === 'full' ? 'full' : 'diff', only: a.only === b.only ? a.only : undefined })

/**
 * 再取得。起動時・画面の切替・ウィンドウが前面に戻ったときは差分、更新ボタンは全件（削除された課題も消すため）。
 * 差分の再取得中にまた差分を頼まれたら待つだけ。それ以外は終わってから、頼まれた内容でやり直す
 */
export function refresh(mode: 'full' | 'diff' = 'diff', only?: string): Promise<void> {
  if (DEMO || BROKEN) return Promise.resolve()
  if (!refreshing) return start({ mode, only })
  if (mode === 'diff' && !queued) return refreshing
  queued = queued ? mergeReq(queued, { mode, only }) : { mode, only }
  next ??= refreshing.catch(() => undefined).then(() => {
    const r = queued!
    queued = null
    next = null
    return start(r)
  })
  return next
}

/** スペースを追加・APIキーを変更 */
export async function addSpace(url: string, key: string): Promise<ApiError | null> {
  if (DEMO) return null
  const r = await window.bpm!.addSpace(url, key)
  if (!r.ok) return r.error
  await refresh('full')
  return null
}

export async function removeSpace(origin: string): Promise<void> {
  if (DEMO) return
  await window.bpm!.removeSpace(origin)
  useSettings.getState().forget(origin)
  await refresh('full')
}

/** 表示するプロジェクトを変えた・対応付けを変えた */
export function settingsChanged(projectKey?: string): void {
  if (DEMO) return
  void refresh('full', projectKey)
}

// ───── 書き込み（1件ずつ順に。失敗した分はBacklogの日付に戻す） ─────
const queue: DateChange[] = []
let worker: Promise<void> | null = null
/** 書き込み中の課題の、Backlogにある（確定した）日付。失敗したらここへ戻す */
const base = new Map<string, DateChange>()

function setDates(changes: DateChange[]): void {
  const m = new Map(changes.map(c => [c.key, c]))
  set(s => ({ issues: s.issues.map(i => (m.has(i.key) ? { ...i, start: m.get(i.key)!.start, due: m.get(i.key)!.due } : i)) }))
}

function writeDates(changes: DateChange[]): void {
  if (!changes.length) return
  const byKey = new Map(get().issues.map(i => [i.key, i]))
  const wants = changes.filter(c => byKey.has(c.key)).map(c => ({ key: c.key, start: c.start, due: c.due }))
  if (!wants.length) return
  setDates(wants)
  if (DEMO) return
  for (const w of wants) {
    // 続けて同じ課題を変えたときも、戻す先は最初の（Backlogにある）日付
    if (!base.has(w.key)) base.set(w.key, { key: w.key, start: byKey.get(w.key)!.start, due: byKey.get(w.key)!.due })
    pending.set(w.key, w)
  }
  queue.push(...wants)
  const keys = new Set(wants.map(w => w.key))
  set(s => {
    const running = !!s.save?.running
    // 残っていた失敗は、今回また変えた課題の分だけ消す
    const failed = (s.save?.failed ?? []).filter(f => !keys.has(f.key))
    return { save: { total: (running ? s.save!.total : 0) + wants.length, done: running ? s.save!.done : 0, running: true, failed } }
  })
  worker ??= run()
}

/** 1件書き込む。通信が切れたときは、実際に保存されたかをBacklogに聞き直す */
async function patch(p: Project, want: DateChange): Promise<BIssue> {
  const path = `/api/v2/issues/${encodeURIComponent(want.key)}`
  try {
    return await call<BIssue>(originOf(p), path, undefined, datePatch(want))
  } catch (e) {
    if (!(e instanceof ApiFail) || e.error.kind !== 'net') throw e
    let now: BIssue
    try {
      now = await call<BIssue>(originOf(p), path)
    } catch {
      throw e
    }
    // 応答だけ届かず、保存はされていた
    if (ymd(now.startDate) === want.start && ymd(now.dueDate) === want.due) return now
    throw new NotSaved(e.error, now)
  }
}

async function run(): Promise<void> {
  while (queue.length) {
    const want = queue.shift()!
    // 同じ課題をこの後にまた変えているか（そのときは画面の値をそのままにする）
    const later = () => queue.some(q => q.key === want.key)
    let failed: Failed | null = null
    const is = get().issues.find(i => i.key === want.key)
    try {
      const p = get().projects.find(x => x.key === is?.projectKey)
      if (!is || !p) throw new ApiFail({ kind: 'notfound', message: '課題が見つかりません' })
      const raw = await patch(p, want)
      const fresh = toIssue(raw, p.key, idMaps.get(p.key) ?? new Map(), get().load[p.key]?.map ?? resolveMap(undefined, []))
      const done = { key: want.key, start: fresh.start, due: fresh.due }
      saved.set(want.key, { change: done, at: Date.now() })
      if (later()) {
        base.set(want.key, done)
      } else {
        base.delete(want.key)
        pending.delete(want.key)
        // 保存した結果（Backlogが返した課題）で置き換える
        set(s => ({ issues: s.issues.map(i => (i.key === fresh.key ? fresh : i)) }))
      }
    } catch (e) {
      const error = asError(e)
      const cur = e instanceof NotSaved ? e.current : null
      // この後にまた変えていれば、そちらの結果に任せる（失敗としては出さない）
      if (!later()) {
        // 通信が切れて聞き直せたときはBacklogの今の日付、それ以外は書き込む前の日付へ戻す
        const back = cur ? { key: want.key, start: ymd(cur.startDate), due: ymd(cur.dueDate) } : base.get(want.key)
        base.delete(want.key)
        pending.delete(want.key)
        if (back) setDates([back])
        failed = { key: want.key, summary: is?.summary ?? '', error, want }
      }
    }
    set(s => ({ save: s.save && { ...s.save, done: s.save.done + 1, failed: failed ? [...s.save.failed.filter(f => f.key !== failed!.key), failed] : s.save.failed } }))
  }
  worker = null
  // 全部うまくいけば保存の表示は消す（失敗があれば残す）
  set(s => ({ save: s.save && s.save.failed.length ? { ...s.save, running: false } : null }))
}

// ───── 撮影用の状態（?sim=…。デモのときだけ） ─────
if (SIM) {
  const KAN = 'KAN'
  const failed = (key: string): Failed => ({ key, summary: DEMO_ISSUES.find(i => i.key === key)!.summary, error: { kind: 'perm', message: '' }, want: { key, start: null, due: null } })
  const at1042 = new Date(`${DEMO_TODAY}T10:42:00`).getTime()
  const patch: Record<string, () => Partial<DataState>> = {
    setup: () => ({ spaces: [], projects: [] }),
    loading: () => ({ load: { ...get().load, [KAN]: { state: 'loading' } } }),
    // 条件に合う課題がない：基幹刷新の課題を全部、条件（担当者）の外の人にする
    empty: () => ({ issues: get().issues.map(i => (i.projectKey === KAN ? { ...i, assignee: '渡辺 彩' } : i)) }),
    'error-net': () => ({ load: { ...get().load, [KAN]: { ...get().load[KAN], error: { kind: 'net', message: '' }, fetchedAt: at1042 } } }),
    'error-auth': () => ({ load: { ...get().load, [KAN]: { state: 'error', error: { kind: 'auth', message: '' } } } }),
    saving: () => ({ save: { total: 4, done: 2, running: true, failed: [] } }),
    'save-failed': () => ({ save: { total: 4, done: 4, running: false, failed: [failed('KAN-23')] } })
  }
  if (patch[SIM]) set(patch[SIM]())
}
