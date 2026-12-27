// 画面が使うデータの入口。Backlogから取得し、変更はBacklogへ書き込む（デモのときはデモデータ）
import { create } from 'zustand'
import { toDay, toIso, localToday } from '../lib/date.ts'
import type { Issue, Milestone, Project, StatusName } from '../lib/types.ts'
import {
  fieldTexts, mergeIssues, PROJECT_COLORS, resolveMap, sinceDate, STD_STATUS, toIssue, toMilestones,
  type BCustomField, type BIssue, type BProject, type BUser, type BVersion, type FieldMap
} from '../lib/backlog.ts'
import { applied, applyEdit, before, draftForm, editForm, EditError, fieldsOf, mergeEdit, parseHours, PRIORITY_ID, withActuals, type Draft, type Edit, type ProjectMeta, type StatusDef, type TypeDef } from '../lib/edit.ts'
import type { ApiError, Method, Query, Space } from '../../../shared/bridge.ts'
import type { Form } from '../../../shared/writes.ts'
import { BROKEN, DEMO, SIM } from './mode.ts'
import { mapKey, useSettings, type PickedProject } from './settings.ts'
import type { IssueFields } from '../lib/issueform.ts'
import { DEMO_ALL_PROJECTS, DEMO_CATEGORIES, DEMO_EXT_ISSUES, DEMO_FIELDS, DEMO_ISSUES, DEMO_MEMBERS, DEMO_MILESTONES, DEMO_PROJECTS, DEMO_SPACE, DEMO_TODAY, DEMO_USERS } from '../demo/data.ts'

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
export interface Failed { key: string; summary: string; error: ApiError; want: Edit }

/** プロジェクトの、書き込みに使う情報（担当者・状態・種別のID） */
export interface Meta { projectId: number; users: { id: number; name: string }[]; statuses: StatusDef[]; types: TypeDef[] }
/** 保存の進み具合（保存中か、失敗が残っているときだけ） */
export interface SaveState { total: number; done: number; running: boolean; failed: Failed[] }

/** 左メニューに登録していないプロジェクト（メンバー画面で、メンバーが担当している課題を数えるため） */
export interface ExtProject { key: string; name: string; host?: string; id?: number }
export interface ExtState {
  state: 'idle' | 'loading' | 'ok' | 'error'
  issues: Issue[]
  projects: ExtProject[]
  error?: ApiError
  /** 読んだ人（この人たちの、完了以外の課題を読んである） */
  people?: string[]
  /** 書き込みに要る情報を読んだ登録外のプロジェクトのマイルストーン */
  milestones?: Milestone[]
}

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
  load: Record<string, ProjectLoad>
  /** プロジェクトごとの、書き込みに使う情報 */
  meta: Record<string, Meta>
  save: SaveState | null
  /** 登録していないプロジェクトの、メンバーが担当している課題（メンバー画面だけで使う。見るだけ） */
  ext: ExtState
  /** 課題を変える（画面にすぐ出して、Backlogへ順に書き込む） */
  writeEdits: (edits: Edit[]) => void
  retryFailed: () => void
  dismissFailed: () => void
}

/** デモの書き込み情報（IDは仮） */
function demoMeta(key: string, projectId: number): Meta {
  return {
    projectId,
    users: (DEMO_USERS[key] ?? []).map((name, i) => ({ id: projectId * 100 + i + 1, name })),
    statuses: (['未対応', '処理中', '処理済み', '完了'] as StatusName[]).map((name, i) => ({ id: i + 1, name })),
    types: ['タスク', 'バグ', '要望', 'その他'].map((name, i) => ({ id: projectId * 10 + i + 1, name }))
  }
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
  meta: Object.fromEntries(DEMO_PROJECTS.map((p, n) => [p.key, demoMeta(p.key, n + 1)])),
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
  load: {},
  meta: {},
  save: null,
  ext: { state: 'idle', issues: [], projects: [] },
  writeEdits: edits => writeEdits(edits),
  retryFailed: () => {
    const f = useData.getState().save?.failed ?? []
    useData.setState({ save: null })
    if (f.length) writeEdits(f.map(x => x.want))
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

async function call<T>(origin: string, path: string, query?: Query, form?: Form, method: Method = form ? 'PATCH' : 'GET'): Promise<T> {
  const r = await window.bpm!.api<T>(origin, method, path, query, form)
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
/** 書き込み待ち・書き込み中の変更（再取得で古い値に戻らないよう、取得した課題に重ねる） */
const pending = new Map<string, Edit>()
/** 書き込みが終わった変更と時刻（取得を始めた後に保存が終わった課題は、取得した古い値でなくこちらを使う） */
const saved = new Map<string, { edit: Edit; at: number }>()
/** 編集画面で保存した課題（Backlogが返した課題まるごと）。保存より前に始めた取得の古い値で戻らないように */
const replaced = new Map<string, { issue: Issue; at: number }>()

const originOf = (p: Project) => get().spaces.find(s => s.host === p.host)?.origin ?? ''

/** プロジェクトのマイルストーン・属性・メンバー・状態・種別を読んだ時刻と中身（差分の再取得で使い回す） */
type MetaData = readonly [BVersion[], BCustomField[], BUser[], { id: number; name: string; color?: string }[] | null, { id: number; name: string }[] | null]
const metaCache = new Map<string, { at: number; data: MetaData }>()
const META_TTL = 10 * 60 * 1000
/** 差分の再取得の間隔の下限 */
const DIFF_GAP = 30 * 1000

const fetchMeta = (origin: string, id: number): Promise<MetaData> => Promise.all([
  call<BVersion[]>(origin, `/api/v2/projects/${id}/versions`),
  call<BCustomField[]>(origin, `/api/v2/projects/${id}/customFields`),
  call<BUser[]>(origin, `/api/v2/projects/${id}/users`),
  call<{ id: number; name: string; color?: string }[]>(origin, `/api/v2/projects/${id}/statuses`).catch(() => null),
  call<{ id: number; name: string }[]>(origin, `/api/v2/projects/${id}/issueTypes`).catch(() => null)
] as const)

/** プロジェクトを読み込む。diff：前回以降に更新された課題だけ（初回や対応付けが変わったときは全件） */
async function loadProject(p: Project, mode: 'full' | 'diff'): Promise<void> {
  const key = p.key, origin = originOf(p)
  const cur = get().load[key]
  const has = cur?.state === 'ok' && cur.fetchedAt != null
  // 画面の切り替えやウィンドウを前面に戻すのが続いても、30秒以内に読めたプロジェクトは読み直さない（更新ボタン＝全件はいつも読む）
  if (mode === 'diff' && has && !cur.error && Date.now() - cur.fetchedAt! < DIFF_GAP) return
  set(s => ({ load: { ...s.load, [key]: has ? { ...cur, busy: true } : { state: 'loading' } } }))
  try {
    const started = Date.now()
    // マイルストーン・属性・メンバー・状態・種別はめったに変わらないので、差分の再取得では10分以内に読んだものを使う
    // （画面の切り替えやウィンドウが前面に戻るたびに5回ずつ呼ばないように。更新ボタン＝全件はいつも読む）
    const kept = metaCache.get(key)
    const reuse = mode === 'diff' && has && kept && started - kept.at < META_TTL
    let data = reuse ? kept.data : await fetchMeta(origin, p.id!)
    if (!reuse) metaCache.set(key, { at: started, data })
    let map = resolveMap(useSettings.getState().maps[mapKey(origin, p.id!)], data[1])
    const sameMap = has && JSON.stringify(cur.map) === JSON.stringify(map)
    let since = mode === 'diff' && sameMap ? sinceDate(cur.fetchedAt!) : undefined
    let raws = await fetchIssues(origin, p.id!, since)
    // 使い回した一覧にないマイルストーン・担当者が付いた課題があれば（Backlogの画面で足された）、一覧を読み直す
    if (reuse) {
      const vs = new Set(data[0].map(v => v.id)), us = new Set(data[2].map(u => u.id))
      if (raws.some(r => r.milestone?.some(m => !vs.has(m.id)) || (r.assignee && !us.has(r.assignee.id)))) {
        data = await fetchMeta(origin, p.id!)
        metaCache.set(key, { at: started, data })
        const map2 = resolveMap(useSettings.getState().maps[mapKey(origin, p.id!)], data[1])
        // 属性の対応付けまで変わったら課題を全件読み直す
        if (JSON.stringify(map2) !== JSON.stringify(map)) { map = map2; since = undefined; raws = await fetchIssues(origin, p.id!, since) }
      }
    }
    const [versions, fields, users, statuses, types] = data
    // 状態の名前は、課題の表示と同じく標準の4つを画面の名前にそろえる
    const meta: Meta | null = statuses && types && {
      projectId: p.id!,
      users: users.map(u => ({ id: u.id, name: u.name })),
      statuses: statuses.map(x => ({ id: x.id, name: STD_STATUS[x.id] ?? x.name, color: STD_STATUS[x.id] ? undefined : x.color })),
      types: types.map(t => ({ id: t.id, name: t.name }))
    }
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
        // 状態・種別を読めなかったら編集はしない（表示はする）
        meta: meta ? { ...s.meta, [key]: meta } : Object.fromEntries(Object.entries(s.meta).filter(([k]) => k !== key)),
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
  const r = replaced.get(i.key)
  const base = r && r.at >= started ? r.issue : i
  const s = saved.get(i.key)
  const done = s && s.at >= started ? applyEdit(base, s.edit) : base
  const w = pending.get(i.key)
  return w ? applyEdit(done, w) : done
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
    // 出すのは自分で追加したプロジェクトだけ（全部を読むとBacklogのアクセス制限にかかるため）。
    // 取得できたときは名前を新しくし、参加していないものは外す
    const base = picked[s.origin] ?? []
    const list = sp.error ? base : base.flatMap(p => sp.list.filter(x => x.id === p.id))
    for (const p of list) {
      // 別のスペースに同じキーのプロジェクトがあれば、先のスペースのものだけ出す
      if (seen.has(p.key)) continue
      seen.add(p.key)
      projects.push({ key: p.key, name: p.name, id: p.id, host: s.host, color: PROJECT_COLORS[projects.length % PROJECT_COLORS.length] })
    }
  }
  // 色を決めたあとで、左メニューで並べ替えた順にする（並べ替えても色は変わらない）
  sortByOrder(projects, useSettings.getState().order)
  const keys = new Set(projects.map(p => p.key))
  set(st => ({
    spaceProjects,
    projects,
    ready: true,
    issues: st.issues.filter(i => keys.has(i.projectKey)),
    milestones: st.milestones.filter(m => keys.has(m.projectKey)),
    load: Object.fromEntries(Object.entries(st.load).filter(([k]) => keys.has(k))),
    // 登録したプロジェクトの課題は登録外に残さない（同じ課題が二重になって編集の対象が食い違わないように）
    ext: { ...st.ext, issues: st.ext.issues.filter(i => !keys.has(i.projectKey)), projects: st.ext.projects.filter(p => !keys.has(p.key)) },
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
      // 同時に読むのは3つまで（一度に要求しすぎてアクセス制限にかからないように）
      const rest = [...ps]
      await Promise.all(Array.from({ length: Math.min(3, rest.length) }, async () => {
        for (let p = rest.shift(); p; p = rest.shift()) await loadProject(p, r.mode)
      }))
      // 登録外は、これまで読んだ人の分だけ読み直す（すべて再取得したとき）
      const extPeople = get().ext.people ?? []
      if (r.mode === 'full' && !r.only && extPeople.length) void loadExternal(extPeople, true)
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
  // 読み込んだ設定でAPIキー待ちだったスペースなら、待ちから外す（どの入力欄から接続しても）
  useSettings.getState().dropWaiting(r.data.origin)
  await refresh('full')
  return null
}

export async function removeSpace(origin: string): Promise<void> {
  if (DEMO) return
  await window.bpm!.removeSpace(origin)
  useSettings.getState().forget(origin)
  await refresh('full')
}

/** 並べ替えた順に並べる（順番を決めていないプロジェクトは後ろに、元の順のまま） */
function sortByOrder(projects: Project[], order: string[]): void {
  const rank = (k: string) => { const n = order.indexOf(k); return n < 0 ? Infinity : n }
  const idx = new Map(projects.map((p, i) => [p.key, i]))
  projects.sort((a, b) => rank(a.key) - rank(b.key) || idx.get(a.key)! - idx.get(b.key)!)
}

/** 左メニューの並び（プロジェクトキーと区切り '~ID'）。並び順にないプロジェクトは末尾 */
export function menuOrder(projects: Project[], order: string[], spacers: Record<string, string>): string[] {
  const keys = new Set(projects.map(p => p.key))
  const out = order.filter(k => (k.startsWith('~') ? Object.hasOwn(spacers, k.slice(1)) : keys.has(k)))
  for (const p of projects) if (!out.includes(p.key)) out.push(p.key)
  return out
}

/** 左メニューのプロジェクト・区切りを並べ替える（from を to の前か後ろへ） */
export function moveProject(from: string, to: string, after: boolean): void {
  if (from === to) return
  const st = useSettings.getState()
  const ids = menuOrder(get().projects, st.order, st.spacers).filter(k => k !== from)
  const at = ids.indexOf(to)
  if (at < 0) return
  ids.splice(after ? at + 1 : at, 0, from)
  st.setOrder(ids)
  const keys = ids.filter(k => !k.startsWith('~'))
  set(s => ({ projects: keys.map(k => s.projects.find(p => p.key === k)!).filter(Boolean) }))
}

/**
 * 登録していないプロジェクトの課題を、人から調べる（担当者を指定して問い合わせる。プロジェクトからは読まない）。
 * 完了は Backlog 側で除く（状態 未対応・処理中・処理済み だけ。プロジェクトで足した状態の課題は取れない）。100件ずつ。
 * 取れるのは APIキーの持ち主が参加しているプロジェクトの課題だけ。実績のカスタム属性は対応付けがないので使わない
 */
async function fetchExternal(people: string[]): Promise<{ issues: Issue[]; projects: ExtProject[] }> {
  const st = get()
  // 書き込み中・保存済みの値を、取得の古い値で戻さないため（登録したプロジェクトと同じ）
  const started = Date.now()
  const issues: Issue[] = []
  const projects: ExtProject[] = []
  if (DEMO) {
    const registered = new Set(st.projects.map(p => p.key))
    issues.push(...DEMO_EXT_ISSUES.filter(i => !registered.has(i.projectKey) && people.includes(i.assignee ?? '') && i.status !== '完了'))
    for (const k of new Set(issues.map(i => i.projectKey))) projects.push({ key: k, name: DEMO_ALL_PROJECTS.find(p => p.key === k)?.name ?? k, host: DEMO_SPACE.host })
    return { issues, projects }
  }
  const emptyMap = resolveMap(undefined, [])
  for (const sp of st.spaces) {
    const mine = st.projects.filter(p => p.host === sp.host)
    const registered = new Set(mine.flatMap(p => (p.id != null ? [p.id] : [])))
    // 名前から、このスペースのユーザーIDへ（登録したプロジェクトのメンバーから引く）
    const ids = [...new Set(mine.flatMap(p => st.meta[p.key]?.users.filter(u => people.includes(u.name)).map(u => u.id) ?? []))]
    if (!ids.length) continue
    const raws: BIssue[] = []
    for (let offset = 0; ; offset += 100) {
      const q: Query = { assigneeId: ids, statusId: [1, 2, 3], count: 100, offset, sort: 'created', order: 'asc' }
      const page = await call<BIssue[]>(sp.origin, '/api/v2/issues', q)
      raws.push(...page)
      if (page.length < 100) break
    }
    const known = new Set(st.projects.map(p => p.key))
    const outside = raws.filter(r => r.projectId == null || !registered.has(r.projectId))
    const idToKey = new Map(outside.map(r => [r.id, r.issueKey]))
    for (const r of outside) {
      const key = r.issueKey.slice(0, r.issueKey.lastIndexOf('-'))
      if (known.has(key)) continue
      if (!idMaps.has(key)) idMaps.set(key, new Map())
      idMaps.get(key)!.set(r.id, r.issueKey)
      extRaw.set(r.issueKey, { raw: r, at: started })
    }
    const list = st.spaceProjects[sp.origin]?.list ?? []
    for (const r of outside) {
      const key = r.issueKey.slice(0, r.issueKey.lastIndexOf('-'))
      // 別のスペースの同じキーの登録済みプロジェクトとは混ぜない
      if (known.has(key)) continue
      // 属性の読み方は取得し終えた時点のもの（取得中に読み方が分かっても空で作らない）
      issues.push(overlay(toIssue(r, key, idToKey, get().load[key]?.map ?? emptyMap), started))
      if (!projects.some(p => p.key === key)) projects.push({ key, name: list.find(p => p.id === r.projectId)?.name ?? key, host: sp.host, id: r.projectId ?? undefined })
    }
  }
  return { issues, projects }
}

/** 登録外の課題の生の値（書き込みに要る属性の読み方が分かったら作り直す） */
const extRaw = new Map<string, { raw: BIssue; at: number }>()
const extMetaPending = new Map<string, Promise<boolean>>()
/** 登録外の情報を順に読むための列 */
let extChain: Promise<boolean> = Promise.resolve(true)

/**
 * 登録外のプロジェクトの、書き込みに要る情報（状態・メンバー・種別・マイルストーン・属性）を読む。
 * 人の画面で登録外の課題を出したときに、プロジェクトごとに1回だけ（すべて再取得したら読み直す）
 */
export function ensureExtMeta(pk: string): Promise<boolean> {
  const s = get()
  if (s.meta[pk] && s.load[pk]?.state === 'ok') return Promise.resolve(true)
  const p = s.ext.projects.find(x => x.key === pk)
  if (!p || s.projects.some(x => x.key === pk)) return Promise.resolve(false)
  const running = extMetaPending.get(pk)
  if (running) return running
  if (DEMO) {
    set(st => ({
      meta: { ...st.meta, [pk]: demoMeta(pk, 90 + st.ext.projects.indexOf(p)) },
      load: { ...st.load, [pk]: { state: 'ok', fetchedAt: Date.now(), fields: [], map: resolveMap(undefined, []) } }
    }))
    return Promise.resolve(true)
  }
  const origin = s.spaces.find(x => x.host === p.host)?.origin
  const id = p.id
  if (!origin || id == null) return Promise.resolve(false)
  set(st => ({ load: { ...st.load, [pk]: { state: 'loading' } } }))
  // 1プロジェクトずつ順に読む（人の画面に登録外のプロジェクトが多くても、一度に何十回も呼ばないように）
  const job = (extChain = extChain.catch(() => false).then(async () => {
    try {
      try {
        const [versions, fields, users, statuses, types] = await Promise.all([
          call<BVersion[]>(origin, `/api/v2/projects/${id}/versions`),
          call<BCustomField[]>(origin, `/api/v2/projects/${id}/customFields`),
          call<BUser[]>(origin, `/api/v2/projects/${id}/users`),
          call<{ id: number; name: string; color?: string }[]>(origin, `/api/v2/projects/${id}/statuses`),
          call<{ id: number; name: string }[]>(origin, `/api/v2/projects/${id}/issueTypes`)
        ])
        const meta: Meta = {
          projectId: id,
          users: users.map(u => ({ id: u.id, name: u.name })),
          statuses: statuses.map(x => ({ id: x.id, name: STD_STATUS[x.id] ?? x.name, color: STD_STATUS[x.id] ? undefined : x.color })),
          types: types.map(t => ({ id: t.id, name: t.name }))
        }
        const map = resolveMap(useSettings.getState().maps[mapKey(origin, id)], fields)
        const ids = idMaps.get(pk) ?? new Map<number, string>()
        set(st => ({
          meta: { ...st.meta, [pk]: meta },
          load: { ...st.load, [pk]: { state: 'ok', fetchedAt: Date.now(), fields, map } },
          ext: {
            ...st.ext,
            milestones: [...(st.ext.milestones ?? []).filter(m => m.projectKey !== pk), ...toMilestones(versions, pk)],
            // 実績日などの属性の読み方が分かったので、課題を作り直す（空のまま書き込むと実績日を今日で上書きしてしまうため）
            issues: st.ext.issues.map(i => {
              const r = i.projectKey === pk ? extRaw.get(i.key) : undefined
              return r ? overlay(toIssue(r.raw, pk, ids, map), r.at) : i
            })
          }
        }))
        return true
      } catch (e) {
        set(st => ({ load: { ...st.load, [pk]: { state: 'error', error: asError(e) } } }))
        return false
      }
    } finally {
      extMetaPending.delete(pk)
    }
  }))
  extMetaPending.set(pk, job)
  return job
}

/** 読み直したら（replace）前の読み込みの結果は捨てる */
let extGen = 0
/** 読み込み中の数と、読み込み中の人 */
let extBusy = 0
const extPending = new Set<string>()

/**
 * 登録外の課題を、その人たちの分だけ読んで足す。replace のときは、これまで読んだ分を読み直す（再取得したとき）
 */
export async function loadExternal(people: string[], replace = false): Promise<void> {
  if (replace) {
    extGen++
    extPending.clear()
  }
  const gen = extGen
  const who = [...new Set(people)].filter(p => !extPending.has(p))
  if (!who.length) return
  who.forEach(p => extPending.add(p))
  extBusy++
  set(s => ({ ext: { ...s.ext, state: 'loading', error: undefined } }))
  try {
    const r = await fetchExternal(who)
    if (gen !== extGen) return
    set(s => {
      const projects = replace ? [] : [...s.ext.projects]
      for (const p of r.projects) if (!projects.some(x => x.key === p.key)) projects.push(p)
      const issues = replace ? [] : s.ext.issues.filter(i => !who.includes(i.assignee ?? ''))
      const nextPeople = replace ? [...who] : [...new Set([...(s.ext.people ?? []), ...who])]
      return { ext: { ...s.ext, issues: [...issues, ...r.issues], projects, people: nextPeople } }
    })
  } catch (e) {
    if (gen === extGen) set(s => ({ ext: { ...s.ext, error: asError(e) } }))
  } finally {
    if (gen === extGen) who.forEach(p => extPending.delete(p))
    extBusy--
    set(s => ({ ext: { ...s.ext, state: extBusy ? 'loading' : s.ext.error ? 'error' : 'ok' } }))
  }
}

/** 登録外の課題を、まだ読んでいない人の分だけ読む（読み込み中の人は待つ） */
export function ensureExternal(people: string[]): void {
  const have = new Set(get().ext.people ?? [])
  const need = people.filter(p => !have.has(p) && !extPending.has(p))
  if (need.length) void loadExternal(need)
}

/** 左のメニューにプロジェクトを足す（そのプロジェクトだけ読み込む） */
export function showProject(origin: string, p: PickedProject): void {
  if (DEMO) {
    const host = get().spaces.find(s => s.origin === origin)?.host
    // デモでは課題のない空のプロジェクトとして足す
    set(s => (s.projects.some(x => x.key === p.key) ? {} : {
      projects: [...s.projects, { key: p.key, name: p.name, host, color: PROJECT_COLORS[s.projects.length % PROJECT_COLORS.length] }],
      load: { ...s.load, [p.key]: { state: 'ok', fetchedAt: Date.now(), fields: [], map: resolveMap(undefined, []) } },
      meta: { ...s.meta, [p.key]: demoMeta(p.key, s.projects.length + 1) }
    }))
    return
  }
  const st = useSettings.getState()
  const cur = st.picked[origin] ?? []
  if (cur.some(x => x.id === p.id)) return
  st.setPicked(origin, [...cur, p])
  void refresh('full', p.key)
}

/** 左のメニューからプロジェクトを外す（ほかのプロジェクトは読み直さない） */
export function hideProject(key: string): void {
  if (DEMO) {
    set(s => ({ projects: s.projects.filter(x => x.key !== key) }))
    return
  }
  const p = get().projects.find(x => x.key === key)
  const origin = get().spaces.find(s => s.host === p?.host)?.origin
  if (!p || !origin) return
  const st = useSettings.getState()
  st.setPicked(origin, (st.picked[origin] ?? []).filter(x => x.id !== p.id))
  void refresh('full', key)
}

/** 表示するプロジェクトを変えた・対応付けを変えた */
export function settingsChanged(projectKey?: string): void {
  if (DEMO) return
  void refresh('full', projectKey)
}

// ───── 書き込み（1件ずつ順に。失敗した分はBacklogの値に戻す） ─────
const queue: Edit[] = []
let worker: Promise<void> | null = null
/** 書き込み中の課題の、Backlogにある（確定した）値。失敗したらここへ戻す */
const base = new Map<string, Edit>()

function setIssues(edits: Edit[]): void {
  const m = new Map<string, Edit>()
  for (const e of edits) m.set(e.key, mergeEdit(m.get(e.key) ?? { key: e.key }, e))
  set(s => {
    const one = (i: Issue) => {
      const e = m.get(i.key)
      if (!e) return i
      const n = applyEdit(i, e)
      // 状態を変えたら色も合わせる（追加した状態はBacklogの色）
      if ('status' in e) n.statusColor = s.meta[i.projectKey]?.statuses.find(x => x.name === e.status)?.color
      return n
    }
    return { issues: s.issues.map(one), ext: { ...s.ext, issues: s.ext.issues.map(one) } }
  })
}

/** 変えられる課題（登録したプロジェクトと、登録外の課題） */
const editableIssues = (): Issue[] => { const s = get(); return [...s.issues, ...s.ext.issues] }
/** 課題のプロジェクト（登録外は人の画面で読んだもの） */
function projectFor(pk: string | undefined): Project | undefined {
  const s = get()
  const p = s.projects.find(x => x.key === pk)
  if (p) return p
  const x = s.ext.projects.find(e => e.key === pk)
  return x && { key: x.key, name: x.name, host: x.host, id: x.id, color: 'var(--tx3)' }
}

/** 書き込みに使う情報（担当者・状態のID、課題キー→ID、先行課題の属性） */
export function projectMeta(projectKey: string): ProjectMeta | null {
  const s = get(), m = s.meta[projectKey]
  if (!m) return null
  const ids = idMaps.get(projectKey)
  const byKey = new Map<string, number>()
  if (ids) for (const [id, k] of ids) byKey.set(k, id)
  // デモは課題番号を仮のIDにする
  const idOf = (k: string) => (DEMO ? (s.issues.some(i => i.key === k) ? Number(k.split('-')[1]) : undefined) : byKey.get(k))
  const map = s.load[projectKey]?.map
  return { ...m, predField: map?.predecessors ?? null, actualStartField: map?.actualStart ?? null, actualEndField: map?.actualEnd ?? null, idOf, fields: s.load[projectKey]?.fields }
}

/**
 * 状態を処理中にしたら実績開始日、処理済み・完了にしたら実績終了日を、空なら今日にする。
 * 画面からの変更（取り消しを作る前）でだけ使う。writeEdits では使わない（取り消し・巻き戻しにまで今日が入らないように）
 */
export function fillActuals(edits: Edit[]): Edit[] {
  if (!edits.some(e => 'status' in e)) return edits
  const byKey = new Map(editableIssues().map(i => [i.key, i]))
  const metas = new Map<string, ProjectMeta | null>()
  // 書き込む日なので、開いたまま日をまたいでも今の日付にする（デモは固定）
  const day = toIso(DEMO ? today : localToday())
  return edits.map(e => {
    const cur = byKey.get(e.key)
    if (!cur || !('status' in e)) return e
    if (!metas.has(cur.projectKey)) metas.set(cur.projectKey, projectMeta(cur.projectKey))
    const m = metas.get(cur.projectKey)
    return m ? withActuals(e, cur, m, day) : e
  })
}

function writeEdits(edits: Edit[]): void {
  const byKey = new Map(editableIssues().map(i => [i.key, i]))
  const wants = edits.filter(e => byKey.has(e.key) && fieldsOf(e).length)
  if (!wants.length) return
  setIssues(wants)
  if (DEMO) return
  for (const w of wants) {
    // 続けて同じ課題を変えたときも、戻す先は最初の（Backlogにある）値。初めて変える項目だけ足す
    const cur = byKey.get(w.key)!
    const b = base.get(w.key) ?? { key: w.key }
    base.set(w.key, mergeEdit(before(cur, w), b))
    pending.set(w.key, mergeEdit(pending.get(w.key) ?? { key: w.key }, w))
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

const fresh = (raw: BIssue, p: Project) => toIssue(raw, p.key, idMaps.get(p.key) ?? new Map(), get().load[p.key]?.map ?? resolveMap(undefined, []))

/** 1件書き込む。通信が切れたときは、実際に保存されたかをBacklogに聞き直す */
async function patch(p: Project, want: Edit): Promise<BIssue> {
  const path = `/api/v2/issues/${encodeURIComponent(want.key)}`
  const m = projectMeta(p.key)
  if (!m) throw new ApiFail({ kind: 'other', message: 'プロジェクトの情報を読み込めていません' })
  let form: Form
  try {
    form = editForm(want, m)
  } catch (e) {
    throw new ApiFail({ kind: 'input', message: e instanceof EditError ? e.message : String(e) })
  }
  try {
    return await call<BIssue>(originOf(p), path, undefined, form)
  } catch (e) {
    if (!(e instanceof ApiFail) || e.error.kind !== 'net') throw e
    let now: BIssue
    try {
      now = await call<BIssue>(originOf(p), path)
    } catch {
      throw e
    }
    // 応答だけ届かず、保存はされていた
    if (applied(fresh(now, p), want)) return now
    throw new NotSaved(e.error, now)
  }
}

/** 失敗の一覧に足す。同じ課題の失敗はまとめる（再試行で両方を送る） */
function addFailed(list: Failed[], f: Failed): Failed[] {
  const old = list.find(x => x.key === f.key)
  return [...list.filter(x => x !== old), old ? { ...f, want: mergeEdit(old.want, f.want) } : f]
}

async function run(): Promise<void> {
  while (queue.length) {
    const want = queue.shift()!
    // 同じ課題をこの後にまた変えているか（そのときは画面の値をそのままにする）
    const later = () => queue.some(q => q.key === want.key)
    let failed: Failed | null = null
    const is = editableIssues().find(i => i.key === want.key)
    try {
      const p = projectFor(is?.projectKey)
      if (!is || !p) throw new ApiFail({ kind: 'notfound', message: '課題が見つかりません' })
      const raw = await patch(p, want)
      const now = fresh(raw, p)
      saved.set(want.key, { edit: mergeEdit(saved.get(want.key)?.edit ?? { key: want.key }, before(now, want)), at: Date.now() })
      // 先に失敗した同じ課題の変更のうち、今回書いた項目は解決済み
      set(s => {
        if (!s.save) return {}
        const f = s.save.failed.find(x => x.key === want.key)
        if (!f) return {}
        const rest: Edit = { key: want.key }
        for (const k of fieldsOf(f.want)) {
          if (k === 'cf') {
            // リストの属性は属性ごと：今回書いた属性だけ解決済み
            const left = Object.fromEntries(Object.entries(f.want.cf!).filter(([id]) => !want.cf || !(id in want.cf)))
            if (Object.keys(left).length) rest.cf = left
          } else if (!(k in want)) (rest as Record<string, unknown>)[k] = f.want[k]
        }
        return { save: { ...s.save, failed: fieldsOf(rest).length ? s.save.failed.map(x => (x === f ? { ...f, want: rest } : x)) : s.save.failed.filter(x => x !== f) } }
      })
      if (later()) {
        // 保存できた項目は、戻す先もBacklogの今の値にする
        base.set(want.key, mergeEdit(base.get(want.key) ?? { key: want.key }, before(now, want)))
      } else {
        base.delete(want.key)
        pending.delete(want.key)
        // 保存した結果（Backlogが返した課題）で置き換える
        const put = (i: Issue) => (i.key === now.key ? now : i)
        set(s => ({ issues: s.issues.map(put), ext: { ...s.ext, issues: s.ext.issues.map(put) } }))
      }
    } catch (e) {
      const error = asError(e)
      const cur = e instanceof NotSaved ? e.current : null
      // この後にまた変えていれば、画面の値はそちらの結果に任せる（失敗は知らせる）
      failed = { key: want.key, summary: is?.summary ?? '', error, want }
      if (!later()) {
        // 通信が切れて聞き直せたときはBacklogの今の値、それ以外は書き込む前の値へ戻す
        const p = projectFor(is?.projectKey)
        const back = cur && p ? before(fresh(cur, p), base.get(want.key) ?? want) : base.get(want.key)
        base.delete(want.key)
        pending.delete(want.key)
        if (back) setIssues([back])
      }
    }
    set(s => ({ save: s.save && { ...s.save, done: s.save.done + 1, failed: failed ? addFailed(s.save.failed, failed) : s.save.failed } }))
  }
  worker = null
  // 全部うまくいけば保存の表示は消す（失敗があれば残す）
  set(s => ({ save: s.save && s.save.failed.length ? { ...s.save, running: false } : null }))
}

/**
 * 課題をBacklogから読み直す（AI相談の変更を反映する直前の確認）。読めた課題は画面の値もBacklogの今の値にする。
 * 書き込み中・読めなかった課題は結果に入れない（呼ぶ側で「確かめられない」として扱う）
 */
export async function latestIssues(keys: string[]): Promise<Map<string, Issue>> {
  const out = new Map<string, Issue>()
  if (DEMO) {
    for (const i of editableIssues()) if (keys.includes(i.key)) out.set(i.key, i)
    return out
  }
  for (const k of keys) {
    if (pending.has(k)) continue
    const p = projectFor(editableIssues().find(i => i.key === k)?.projectKey)
    if (!p) continue
    try {
      out.set(k, fresh(await call<BIssue>(originOf(p), `/api/v2/issues/${encodeURIComponent(k)}`), p))
    } catch {
      // 読めなければ入れない
    }
  }
  if (out.size) {
    const put = (i: Issue) => out.get(i.key) ?? i
    set(s => ({ issues: s.issues.map(put), ext: { ...s.ext, issues: s.ext.issues.map(put) } }))
  }
  return out
}

/** 書き込みが終わるのを待つ（最大 ms）。その課題の失敗を返す。終わらなければ null */
export function saveSettled(keys: string[], ms = 30_000): Promise<Failed[] | null> {
  const done = () => { const sv = get().save; return !sv || !sv.running }
  const result = () => (get().save?.failed ?? []).filter(f => keys.includes(f.key))
  if (done()) return Promise.resolve(result())
  return new Promise(resolve => {
    const t = setTimeout(() => { un(); resolve(null) }, ms)
    const un = useData.subscribe(() => { if (done()) { clearTimeout(t); un(); resolve(result()) } })
  })
}

/** 課題のコメント（新しい順） */
export interface IssueComment { id: number; author: string; created: string; content: string }

/**
 * 課題の最近のコメントを、押したときに1回だけ問い合わせる（一括では読まない）。
 * 状態の変更だけの記録（本文なし）は除き、本文のあるものを新しい順に n 件
 */
export async function fetchComments(key: string, n = 5): Promise<{ ok: true; list: IssueComment[] } | { ok: false; error: ApiError }> {
  if (DEMO) {
    await new Promise(r => setTimeout(r, 300))
    const is = editableIssues().find(i => i.key === key)
    const list: IssueComment[] = is?.assignee
      ? [
          { id: 2, author: is.assignee, created: '2026-12-04T15:40:00Z', content: `${is.summary}の進み具合を更新しました。\n残りは確認だけです。` },
          { id: 1, author: '青木', created: '2026-12-01T09:12:00Z', content: '着手したら状態を処理中にしてください。' }
        ]
      : []
    return { ok: true, list }
  }
  const is = editableIssues().find(i => i.key === key)
  const p = projectFor(is?.projectKey)
  if (!p) return { ok: false, error: { kind: 'notfound', message: '課題が見つかりません' } }
  try {
    const raw = await call<{ id: number; content: string | null; created: string; createdUser?: { name?: string } | null }[]>(
      originOf(p), `/api/v2/issues/${encodeURIComponent(key)}/comments`, { count: 100, order: 'desc' })
    const list = raw.filter(c => c.content?.trim()).slice(0, n)
      .map(c => ({ id: c.id, author: c.createdUser?.name ?? '（不明）', created: c.created, content: c.content!.trim() }))
    return { ok: true, list }
  } catch (e) {
    return { ok: false, error: asError(e) }
  }
}

/** 課題を追加する（すぐBacklogに作り、返ってきた課題を足す）。デモでは手元だけで足す */
export async function createIssue(projectKey: string, d: Draft): Promise<{ ok: true; issue: Issue } | { ok: false; error: ApiError }> {
  const p = get().projects.find(x => x.key === projectKey)
  const m = projectMeta(projectKey)
  if (!p || !m) return { ok: false, error: { kind: 'other', message: 'プロジェクトの情報を読み込めていません' } }
  let form: Form
  try {
    form = draftForm(d, m)
  } catch (e) {
    return { ok: false, error: { kind: 'input', message: e instanceof EditError ? e.message : String(e) } }
  }
  let issue: Issue
  if (DEMO) {
    const n = Math.max(0, ...get().issues.filter(i => i.projectKey === projectKey).map(i => Number(i.key.split('-')[1]) || 0)) + 1
    issue = {
      key: `${projectKey}-${n}`, projectKey, summary: d.summary.trim(), description: d.description?.trim() ? d.description : undefined, assignee: d.assignee, status: '未対応', milestoneId: d.milestoneId, parentKey: d.parentKey,
      start: d.start, due: d.due, actualStart: null, actualEnd: null, estimatedHours: d.estimatedHours, actualHours: null, predecessors: [],
      issueType: m.types.find(t => t.id === d.typeId)?.name ?? null, categories: [], priority: d.priority
    }
  } else {
    try {
      const raw = await call<BIssue>(originOf(p), '/api/v2/issues', undefined, form, 'POST')
      const ids = idMaps.get(projectKey) ?? new Map<number, string>()
      ids.set(raw.id, raw.issueKey)
      idMaps.set(projectKey, ids)
      issue = fresh(raw, p)
    } catch (e) {
      const error = asError(e)
      // 応答だけ届かなかった場合は作られている。押し直して二重に作らないよう知らせる
      if (error.kind === 'net') return { ok: false, error: { ...error, message: '通信が切れました。作られている場合があるので、再取得して確かめてから追加し直してください' } }
      return { ok: false, error }
    }
  }
  set(s => ({ issues: [...s.issues, issue] }))
  return { ok: true, issue }
}

/** マイルストーンを追加する（Backlogにすぐ送る）。日付は 'YYYY-MM-DD' か '' */
export async function createMilestone(projectKey: string, d: { name: string; start: string; due: string; description: string }): Promise<{ ok: true } | { ok: false; error: ApiError }> {
  const p = get().projects.find(x => x.key === projectKey)
  if (!p) return { ok: false, error: { kind: 'other', message: 'プロジェクトの情報を読み込めていません' } }
  const name = d.name.trim()
  if (!name || /[\r\n]/.test(name) || name.length > 255) return { ok: false, error: { kind: 'input', message: '名前を1行で入れてください' } }
  if (d.start && d.due && d.start > d.due) return { ok: false, error: { kind: 'input', message: '期日が開始日より前です' } }
  let ms: Milestone
  if (DEMO) {
    ms = { id: Math.max(0, ...get().milestones.map(m => m.id)) + 1, projectKey, name, due: d.due || null, start: d.start || null, description: d.description.trim() }
  } else {
    if (p.id == null) return { ok: false, error: { kind: 'other', message: 'プロジェクトの情報を読み込めていません' } }
    const form: Form = { name }
    if (d.start) form.startDate = d.start
    if (d.due) form.releaseDueDate = d.due
    if (d.description.trim()) form.description = d.description.trim()
    try {
      const raw = await call<BVersion>(originOf(p), `/api/v2/projects/${p.id}/versions`, undefined, form, 'POST')
      ms = toMilestones([raw], projectKey)[0]
    } catch (e) {
      const error = asError(e)
      if (error.kind === 'net') return { ok: false, error: { ...error, message: '通信が切れました。作られている場合があるので、再取得して確かめてから追加し直してください' } }
      return { ok: false, error }
    }
  }
  // 足したマイルストーンが次の差分の再取得で消えないよう、使い回しを捨てる
  metaCache.delete(projectKey)
  set(s => ({ milestones: [...s.milestones, ms] }))
  return { ok: true }
}

/** マイルストーンの変更：名前・日付・説明の更新、期日だけの更新、完了（アーカイブ）、削除 */
export type MilestoneChange =
  | { kind: 'edit'; name: string; start: string; due: string; description: string; before?: { name: string; start: string; due: string; description: string } }
  | { kind: 'due'; due: string }
  | { kind: 'archive' }
  | { kind: 'delete' }

/**
 * マイルストーンを変えてBacklogにすぐ反映する（登録外のプロジェクトのものも）。
 * 書き込む前にBacklogから最新を読み直し、変えていない項目（他の人の変更）を上書きしない。
 * 完了・削除したものは一覧から外す。削除したものは課題からも外す（Backlogも課題から外す）
 */
export async function changeMilestone(m: Milestone, c: MilestoneChange): Promise<{ ok: true } | { ok: false; error: ApiError }> {
  const st = get()
  const p = st.projects.find(x => x.key === m.projectKey) ?? st.ext.projects.find(x => x.key === m.projectKey)
  if (!p) return { ok: false, error: { kind: 'other', message: 'プロジェクトの情報を読み込めていません' } }
  let next: Milestone | null = m
  if (c.kind === 'edit') {
    const name = c.name.trim()
    if (!name || /[\r\n]/.test(name) || name.length > 255) return { ok: false, error: { kind: 'input', message: '名前を1行で入れてください' } }
    if (c.start && c.due && c.start > c.due) return { ok: false, error: { kind: 'input', message: '期日が開始日より前です' } }
    const description = c.description === (c.before?.description ?? m.description ?? '') ? m.description : c.description.trim()
    next = { ...m, name, start: c.start || null, due: c.due || null, description }
  } else if (c.kind === 'due') {
    if (m.start && c.due && m.start > c.due) return { ok: false, error: { kind: 'input', message: '期日が開始日より前です' } }
    next = { ...m, due: c.due || null }
  } else next = null
  if (!DEMO) {
    const origin = st.spaces.find(s => s.host === p.host)?.origin ?? ''
    if (p.id == null || !origin) return { ok: false, error: { kind: 'other', message: 'プロジェクトの情報を読み込めていません' } }
    const path = `/api/v2/projects/${p.id}/versions/${m.id}`
    try {
      if (c.kind === 'delete') await call(origin, path, undefined, undefined, 'DELETE')
      else {
        // 保存直前にBacklogから最新を読み直し、他の人が変えた項目を上書きしないようにする
        const latestList = await call<BVersion[]>(origin, `/api/v2/projects/${p.id}/versions`)
        const latestRaw = latestList.find(v => v.id === m.id)
        if (!latestRaw) {
          metaCache.delete(m.projectKey)
          return { ok: false, error: { kind: 'other', message: 'このマイルストーンはBacklog上で削除されています。再取得して確かめてください' } }
        }
        if (latestRaw.archived) {
          metaCache.delete(m.projectKey)
          return { ok: false, error: { kind: 'other', message: 'このマイルストーンはBacklog上ですでにアーカイブされています。再取得して確かめてください' } }
        }
        const latest = { ...toMilestones([latestRaw], m.projectKey)[0], description: latestRaw.description ?? '' }
        let merged = latest
        if (c.kind === 'due') {
          if (latest.start && c.due && latest.start > c.due) {
            return { ok: false, error: { kind: 'input', message: `Backlog上の開始日（${latest.start}）より前にはできません` } }
          }
          merged = { ...latest, due: c.due || null }
        } else if (c.kind === 'edit') {
          const b = c.before
          const name = (!b || c.name !== b.name) ? c.name.trim() : latest.name
          const start = (!b || c.start !== b.start) ? (c.start || null) : latest.start
          const due = (!b || c.due !== b.due) ? (c.due || null) : latest.due
          const description = c.description === (b?.description ?? m.description ?? '') ? latest.description : c.description.trim()
          if (start && due && start > due) return { ok: false, error: { kind: 'input', message: '期日が開始日より前です' } }
          merged = { ...latest, name, start, due, description }
        }
        const form: Form = { name: merged.name, startDate: merged.start ?? '', releaseDueDate: merged.due ?? '', description: merged.description ?? '' }
        if (c.kind === 'archive') form.archived = 'true'
        const raw = await call<BVersion>(origin, path, undefined, form, 'PATCH')
        // 画面にはBacklogが返した値を出す（送った値どおりに変わらなかったときも食い違わないように）。アーカイブ済みなら一覧から外れる
        next = toMilestones([raw], m.projectKey)[0] ?? null
      }
    } catch (e) {
      const error = asError(e)
      if (error.kind === 'net') return { ok: false, error: { ...error, message: '通信が切れました。反映されている場合があるので、再取得して確かめてください' } }
      return { ok: false, error }
    }
  }
  // 次の差分の再取得で古いマイルストーンに戻らないよう、使い回しを捨てる
  metaCache.delete(m.projectKey)
  const swap = (list: Milestone[]) => list.flatMap(x => (x.id !== m.id || x.projectKey !== m.projectKey ? [x] : next ? [next] : []))
  const unlink = (list: Issue[]) => (c.kind === 'delete' ? list.map(i => (i.projectKey === m.projectKey && i.milestoneId === m.id ? { ...i, milestoneId: null } : i)) : list)
  set(s => ({
    milestones: swap(s.milestones),
    issues: unlink(s.issues),
    ext: { ...s.ext, milestones: s.ext.milestones ? swap(s.ext.milestones) : s.ext.milestones, issues: unlink(s.ext.issues) }
  }))
  return { ok: true }
}

// ───── 課題の編集（編集画面。開くたびにBacklogから読み直し、変えた項目だけを送る） ─────

export interface Choice { id: number; name: string }
/** 編集画面の選択肢 */
export interface EditChoices {
  categories: Choice[]
  resolutions: Choice[]
  /** カスタム属性の定義 */
  defs: BCustomField[]
}
type Fail = { ok: false; error: ApiError }

/** 完了理由（Backlogで決まっている）。スペースごとに1回だけ読む */
const resolutionsOf = new Map<string, Choice[]>()
const DEMO_RESOLUTIONS: Choice[] = ['対応済み', '対応しない', '無効', '重複', '再現しない'].map((name, id) => ({ id, name }))
/** デモ：手元で変えたカスタム属性・カテゴリー（課題の形に入っていないもの） */
const demoExtra = new Map<string, { custom: Record<number, unknown>; categoryIds?: number[] }>()

/** デモの課題を、Backlogから取った形にする */
function demoRaw(i: Issue): BIssue {
  const m = projectMeta(i.projectKey)!
  const map = get().load[i.projectKey]?.map
  const x = demoExtra.get(i.key)
  const prio = i.priority ? PRIORITY_ID[i.priority] : 3
  const custom: { id: number; name?: string; value: unknown }[] = Object.entries(x?.custom ?? {}).map(([id, value]) => ({ id: Number(id), value }))
  const put = (id: number | null | undefined, value: unknown) => { if (id != null && !custom.some(c => c.id === id)) custom.push({ id, value }) }
  put(map?.actualStart, i.actualStart)
  put(map?.actualEnd, i.actualEnd)
  put(map?.predecessors, i.predecessors.join(','))
  // リスト型の値（デモの大区分・小区分など）は選択肢のIDを引いて入れる
  const defs = (get().load[i.projectKey]?.fields ?? []) as BCustomField[]
  for (const [id, name] of Object.entries(i.attrs ?? {})) {
    const it = defs.find(d => d.id === Number(id))?.items?.find(x => x.name === name)
    if (it) put(Number(id), { id: it.id, name })
  }
  return {
    id: Number(i.key.split('-')[1]), issueKey: i.key, summary: i.summary, description: i.description ?? '',
    status: { id: m.statuses.find(s => s.name === i.status)?.id ?? 1, name: i.status },
    assignee: i.assignee ? { id: m.users.find(u => u.name === i.assignee)?.id ?? 0, name: i.assignee } : null,
    issueType: { id: m.types.find(t => t.name === i.issueType)?.id ?? m.types[0]?.id, name: i.issueType ?? '' },
    priority: { id: prio, name: i.priority ?? '中' },
    category: x?.categoryIds ? x.categoryIds.map(id => ({ id, name: '' })) : DEMO_CATEGORIES.filter(c => i.categories.includes(c.name)),
    milestone: i.milestoneId != null ? [{ id: i.milestoneId }] : [], versions: [],
    parentIssueId: i.parentKey ? m.idOf(i.parentKey) ?? null : null,
    startDate: i.start, dueDate: i.due, estimatedHours: i.estimatedHours, actualHours: i.actualHours, resolution: null,
    customFields: custom
  }
}

/** デモ：編集画面の値で手元の課題を変える */
function demoApply(i: Issue, v: IssueFields, defs: BCustomField[]): Issue {
  const m = projectMeta(i.projectKey)!
  const map = get().load[i.projectKey]?.map
  const keyOf = (id: number | null) => (id == null ? null : get().issues.find(x => x.projectKey === i.projectKey && Number(x.key.split('-')[1]) === id)?.key ?? null)
  const val = (id: number | null | undefined) => (id == null ? undefined : v.custom[id])
  const custom: Record<number, unknown> = {}
  for (const d of defs) {
    const c = v.custom[d.id]
    custom[d.id] = Array.isArray(c) ? c.map(id => ({ id: Number(id), name: d.items?.find(x => String(x.id) === id)?.name ?? '' }))
      : (d.typeId === 5 || d.typeId === 8) ? (c ? { id: Number(c), name: d.items?.find(x => String(x.id) === c)?.name ?? '' } : null) : c || null
  }
  demoExtra.set(i.key, { custom, categoryIds: v.categoryIds })
  const h = (s: string) => parseHours(s) ?? null
  const prio = (Object.keys(PRIORITY_ID) as (keyof typeof PRIORITY_ID)[]).find(k => PRIORITY_ID[k] === v.priorityId) ?? '中'
  const as = val(map?.actualStart), ae = val(map?.actualEnd), pr = val(map?.predecessors)
  return {
    ...i, summary: v.summary.trim(), description: v.description || undefined,
    status: m.statuses.find(s => s.id === v.statusId)?.name ?? i.status,
    assignee: m.users.find(u => u.id === v.assigneeId)?.name ?? null,
    issueType: m.types.find(t => t.id === v.issueTypeId)?.name ?? i.issueType,
    priority: prio, categories: DEMO_CATEGORIES.filter(c => v.categoryIds.includes(c.id)).map(c => c.name),
    milestoneId: v.milestoneId, parentKey: keyOf(v.parentIssueId),
    start: v.startDate || null, due: v.dueDate || null, estimatedHours: h(v.estimatedHours), actualHours: h(v.actualHours),
    actualStart: typeof as === 'string' ? as || null : i.actualStart, actualEnd: typeof ae === 'string' ? ae || null : i.actualEnd,
    predecessors: typeof pr === 'string' ? pr.split(',').map(s => s.trim()).filter(Boolean) : i.predecessors,
    // 列に出す値も作り直す
    cf: fieldTexts({ customFields: defs.map(d => ({ id: d.id, name: d.name, value: custom[d.id] })) }),
    // 1つだけ選ぶリストの値（まとめ方に使う）を作り直す
    attrs: (() => {
      const a: Record<number, string> = {}
      for (const d of defs) { const c = custom[d.id] as { name?: string } | null; if ((d.typeId === 5 || d.typeId === 8) && c?.name) a[d.id] = c.name }
      return Object.keys(a).length ? a : undefined
    })()
  }
}

/** この課題の書き込み待ち（ガントでの変更）が終わるまで待つ。編集画面で読み直す・保存する前に */
async function settled(key: string): Promise<void> {
  while (worker && (pending.has(key) || queue.some(q => q.key === key))) await worker
}

/** 編集画面を開く：課題をBacklogから読み直し、選択肢をそろえる */
export async function openIssue(key: string): Promise<{ ok: true; raw: BIssue; choices: EditChoices } | Fail> {
  const s = get()
  const i = editableIssues().find(x => x.key === key)
  const p = i && projectFor(i.projectKey)
  if (!i || !p || !projectMeta(p.key)) return { ok: false, error: { kind: 'other', message: 'プロジェクトの情報を読み込めていません' } }
  const defs = (s.load[p.key]?.fields ?? []) as BCustomField[]
  if (DEMO) return { ok: true, raw: demoRaw(i), choices: { categories: DEMO_CATEGORIES, resolutions: DEMO_RESOLUTIONS, defs } }
  const origin = originOf(p)
  // ガントで変えた直後なら、その書き込みが終わってから読む（古い値を「変更前」にしない）
  await settled(key)
  try {
    const [raw, categories, resolutions] = await Promise.all([
      call<BIssue>(origin, `/api/v2/issues/${encodeURIComponent(key)}`),
      call<Choice[]>(origin, `/api/v2/projects/${p.id}/categories`).catch(() => [] as Choice[]),
      resolutionsOf.get(origin) ?? call<Choice[]>(origin, '/api/v2/resolutions').catch(() => [] as Choice[])
    ])
    if (resolutions.length) resolutionsOf.set(origin, resolutions)
    return { ok: true, raw, choices: { categories: categories.map(c => ({ id: c.id, name: c.name })), resolutions, defs } }
  } catch (e) {
    return { ok: false, error: asError(e) }
  }
}

/** 編集画面の変更を保存する（変えた項目だけ）。保存できたら画面の課題も置き換える */
export async function saveIssue(key: string, form: Form, after: IssueFields, defs: BCustomField[]): Promise<{ ok: true } | Fail> {
  const i = editableIssues().find(x => x.key === key)
  const p = i && projectFor(i.projectKey)
  if (!i || !p) return { ok: false, error: { kind: 'other', message: '課題が見つかりません' } }
  if (!Object.keys(form).length) return { ok: true }
  let next: Issue
  if (DEMO) next = demoApply(i, after, defs)
  else {
    // ガントでの変更がまだ送られていれば、その後に送る（並べて送って古い値で上書きしないように）
    await settled(key)
    try {
      next = fresh(await call<BIssue>(originOf(p), `/api/v2/issues/${encodeURIComponent(key)}`, undefined, form, 'PATCH'), p)
    } catch (e) {
      const error = asError(e)
      if (error.kind === 'net') return { ok: false, error: { ...error, message: '通信が切れました。保存されている場合があるので、再取得して確かめてください' } }
      return { ok: false, error }
    }
  }
  // 保存より前に始めた取得の古い値で戻らないように
  replaced.set(key, { issue: next, at: Date.now() })
  saved.delete(key)
  const put = (x: Issue) => (x.key === key ? next : x)
  set(st => ({ issues: st.issues.map(put), ext: { ...st.ext, issues: st.ext.issues.map(put) } }))
  return { ok: true }
}

// ───── 撮影用の状態（?sim=…。デモのときだけ） ─────
if (SIM) {
  const KAN = 'KAN'
  const failed = (key: string): Failed => ({ key, summary: DEMO_ISSUES.find(i => i.key === key)!.summary, error: { kind: 'perm', message: '' }, want: { key } })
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
