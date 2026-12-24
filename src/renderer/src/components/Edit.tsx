// 課題の編集に使う部品（モック edit-cell / bulk-pick / row-menu / add-issue / cond-add / save-view / preds）
// 選択肢・行の右クリックメニュー・選択中の操作バー・課題の追加・先行課題・条件・表示の保存
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Menu, MenuItem } from './Menu.tsx'
import { statusStyle } from './GanttBody.tsx'
import { canParent, cfValue, isListField, parseHours, PRIORITY_ID, type Draft } from '../lib/edit.ts'
import { MISSING_LABEL, SORT_LABEL, type Filters, type Missing, type SortKey } from '../lib/tree.ts'
import { fmtMD, toDay } from '../lib/date.ts'
import type { Issue, Milestone, Priority, StatusName } from '../lib/types.ts'
import type { FilterId } from '../store/ui.ts'
import type { Meta } from '../store/data.ts'
import type { BCustomField } from '../lib/backlog.ts'
import { likeMatch } from '../lib/names.ts'
import type { ListField } from '../lib/grouping.ts'
import { badNumber, customDraftForm, missingRequired, type CustomValue } from '../lib/issueform.ts'
import { CustomFields } from './IssueDialog.tsx'
import { usePickLoad } from './PersonPanel.tsx'
import { SQ_COLORS } from '../lib/load.ts'

/** 選んで変える項目。'cf:<属性ID>' はリストの属性（大区分など） */
export type PickKind = 'assignee' | 'status' | 'milestone' | 'parent' | `cf:${number}`
/** 横に開く選択肢。'unpred' は右クリックの「先行課題を外す」（値は先行課題キー、null＝すべて） */
type SubKind = PickKind | 'unpred'
/** リストの属性の選択肢なら、その属性ID */
export const cfIdOf = (k: SubKind): number | null => (k.startsWith('cf:') ? Number(k.slice(3)) : null)
/** 選んだ値：担当者名（null＝未割当）・状態名・マイルストーンID（null＝なし）・親課題キー（null＝親なし） */
export type PickValue = string | number | null

const NO_ISSUES: Issue[] = []
const md = (iso: string | null) => (iso ? fmtMD(toDay(iso)) : '')
/** マイルストーンの並び（期日順、期日なしは後ろ） */
export const sortMs = (ms: Milestone[]) => [...ms].sort((a, b) => ((a.due ?? '￿') < (b.due ?? '￿') ? -1 : (a.due ?? '￿') > (b.due ?? '￿') ? 1 : a.id - b.id))

/** 対象が全部同じ値ならその値（選択肢に印を付ける） */
function common<T>(xs: T[]): T | undefined {
  return xs.length && xs.every(x => x === xs[0]) ? xs[0] : undefined
}

export interface PickData {
  meta: Meta
  milestones: Milestone[]
  /** プロジェクトの全課題（親課題の候補） */
  issues: Issue[]
  /** 担当者の短い名前 */
  names: Map<string, string>
  /** カスタム属性の定義（追加・編集の画面で使う） */
  fields: BCustomField[]
}

/**
 * 値を選ぶ小さなメニュー（担当者・状態・マイルストーン・親課題）。見た目はモックの「担当者を検索」（.pop）
 * targets：変える課題（選択中なら複数）
 */
/** 選択肢の幅（右クリックメニューで横に開くとき、右端で左へ回すのに使う） */
export const pickWidth = (kind: SubKind) => (kind === 'status' ? 150 : kind === 'parent' || kind === 'unpred' ? 260 : kind === 'milestone' ? 206 : cfIdOf(kind) != null ? 220 : 280)

export function ValuePicker({ kind, x, y, anchor, above, focus = true, targets, data, onPick, onClose }: {
  kind: SubKind; x: number; y: number; anchor?: HTMLElement; above?: boolean
  /** 検索欄にすぐ入力できるようにする（マウスを乗せて開いたときは奪わない） */
  focus?: boolean
  targets: Issue[]; data: PickData; onPick: (v: PickValue) => void; onClose: () => void
}) {
  const [q, setQ] = useState('')
  // 担当者：選ぶ課題の予定期間に、ほかに抱えている課題（全プロジェクト）を週ごとに並べる
  const userNames = useMemo(() => data.meta.users.map(u => u.name), [data.meta.users])
  const load = usePickLoad(kind === 'assignee' ? targets : NO_ISSUES, userNames)
  // キーボードで選ぶ行（検索語を入れたとき、または↑↓を押したときだけ出す）
  const [kb, setKb] = useState(-1)
  const check = <i className="ti ti-check" style={{ marginLeft: 'auto' }} />
  const n = targets.length > 1 ? `（${targets.length}件）` : ''
  const hit = (s: string) => !q.trim() || s.toLowerCase().includes(q.trim().toLowerCase())
  type Item = { id: string; value: PickValue; on: boolean; body: ReactNode; dim?: boolean; sep?: boolean }
  let items: Item[] = []
  let search: string | null = null
  if (kind === 'assignee') {
    search = `担当者を検索${n}`
    const cur = common(targets.map(t => t.assignee))
    items = data.meta.users.filter(u => hit(u.name)).map(u => ({
      id: u.name, value: u.name, on: cur === u.name,
      body: <>
        <span className="nm">{data.names.get(u.name) ?? u.name.slice(0, 2)}</span>
        <span className="unm">{u.name}</span>
        {load && (() => {
          const l = load.of(u.name)
          return (
            <span className="uload" title={`この課題の予定期間に、ほかに ${l.count}件（全プロジェクト・完了以外）`}>
              {l.levels.map((lv, k) => <i key={k} style={{ background: SQ_COLORS[lv] }} />)}
              <em>{l.count}件</em>
            </span>
          )
        })()}
        {cur === u.name ? check : load && <i className="ti ti-check" style={{ visibility: 'hidden' }} />}
      </>
    }))
    if (hit('未割当')) items.push({ id: '-', value: null, on: cur === null, dim: true, body: <><i className="ti ti-user-off" />未割当{cur === null && check}</> })
  } else if (kind === 'status') {
    const cur = common(targets.map(t => t.status))
    items = data.meta.statuses.map(s => ({ id: s.name, value: s.name, on: cur === s.name, body: <><span className="st" style={statusStyle({ status: s.name, statusColor: s.color })}>{s.name}</span>{cur === s.name && check}</> }))
  } else if (kind === 'milestone') {
    const cur = common(targets.map(t => t.milestoneId))
    items = sortMs(data.milestones).map(m => ({
      id: String(m.id), value: m.id, on: cur === m.id,
      body: <><span className="ms">◆</span>{m.name}<em>{m.due ? md(m.due) : '期日なし'}</em>{cur === m.id && <i className="ti ti-check" />}</>
    }))
    items.push({ id: '-', value: null, on: cur === null, dim: true, body: <><span style={{ color: 'var(--line2)' }}>◇</span>マイルストーンなし{cur === null && check}</> })
  } else if (kind === 'unpred') {
    items = (targets[0]?.predecessors ?? []).map(k => ({
      id: k, value: k, on: false,
      body: <><span className="key">{k}</span><span className="pn">{data.issues.find(i => i.key === k)?.summary}</span></>
    }))
    items.push({ id: '-', value: null, on: false, sep: true, body: <><i className="ti ti-unlink" />すべて外す</> })
  } else if (cfIdOf(kind) != null) {
    // リストの属性：選択肢をBacklogの並びで。対象の課題がほかのリストの属性でそろっていれば（大区分が同じなど）、
    // その値の課題で使われている選択肢を先に出す（小区分のように、ほかの属性ごとに使う値が決まっているとき選びやすいように）
    const def = data.fields.find(f => f.id === cfIdOf(kind))
    const name = def?.name ?? ''
    search = `${name}を検索${n}`
    const cur = common(targets.map(t => cfValue(t, def?.id ?? -1, name)))
    const others = data.fields.filter(f => isListField(f) && f.name !== name)
      .flatMap(f => { const v = common(targets.map(t => cfValue(t, f.id, f.name))); return v != null ? [[f, v] as const] : [] })
    const used = new Set(others.length
      ? data.issues.filter(i => others.every(([f, v]) => cfValue(i, f.id, f.name) === v)).flatMap(i => { const v = cfValue(i, def?.id ?? -1, name); return v ? [v] : [] })
      : [])
    const all = (def?.items ?? []).filter(it => hit(it.name))
    const first = all.filter(it => used.has(it.name)), rest = all.filter(it => !used.has(it.name))
    const row = (it: { id: number; name: string }, dim = false): Item => ({ id: String(it.id), value: it.name, on: cur === it.name, dim, body: <>{it.name}{cur === it.name && check}</> })
    items = [...first.map(it => row(it)), ...rest.map(it => row(it, first.length > 0))]
    // 必須の属性は空にできない
    if (!def?.required && hit('空にする なし')) items.push({ id: '-', value: null, on: cur === null, dim: true, body: <><span style={{ color: 'var(--line2)' }}>—</span>空にする{cur === null && check}</> })
  } else {
    search = '親にする課題を検索'
    const cur = common(targets.map(t => t.parentKey))
    items = data.issues
      .filter(p => !p.parentKey && targets.every(t => canParent(t, p, data.issues)) && hit(`${p.key} ${p.summary}`))
      .slice(0, 60)
      .map(p => ({ id: p.key, value: p.key, on: cur === p.key, body: <><span className="key">{p.key}</span><span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.summary}</span>{cur === p.key && check}</> }))
    if (targets.some(t => t.parentKey)) items.push({ id: '-', value: null, on: false, dim: true, body: <><i className="ti ti-arrow-bar-up" />親から外す</> })
  }
  const pick = (v: PickValue) => {
    onClose()
    onPick(v)
  }
  const cur = kb >= 0 ? Math.min(kb, items.length - 1) : q.trim() ? items.findIndex(it => it.value !== null) : -1
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (items.length) setKb(((cur < 0 ? (e.key === 'ArrowDown' ? -1 : 0) : cur) + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length)
    }
    // 何も選んでいない Enter では変えない（手が滑って担当者が変わらないように）
    if (e.key === 'Enter' && cur >= 0 && items[cur]) {
      e.preventDefault()
      pick(items[cur].value)
    }
  }
  return (
    <Menu x={x} y={y} width={pickWidth(kind)} anchor={anchor} above={above} onClose={onClose} className="pop">
      {search !== null ? (
        <input autoFocus={focus} value={q} placeholder={search} onChange={e => { setQ(e.target.value); setKb(-1) }} onKeyDown={onKey} />
      ) : (
        // 検索欄のない選択肢も↑↓とEnterで選べるように
        <input className="kbonly" autoFocus={focus} aria-label="↑↓で選んでEnter" readOnly onKeyDown={onKey} />
      )}
      <div className="scroll">
        {items.map((it, i) => (
          <Fragment key={it.id}>
            {it.sep && <div className="sep" />}
            <div className={`o ${it.on ? 'on' : ''} ${i === cur ? 'kb' : ''}`} role="menuitem" style={it.dim ? { color: 'var(--tx3)' } : undefined} onClick={() => pick(it.value)}>
              {it.body}
            </div>
          </Fragment>
        ))}
        {!items.length && <div className="empty">{kind === 'parent' ? '親にできる課題がありません' : '見つかりません'}</div>}
      </div>
    </Menu>
  )
}

/** 行の右クリックメニュー。担当者・状態・マイルストーン・親課題は横に選択肢を開く */
/** 子課題の予定の範囲（最も早い開始日〜最も遅い期限日）。日付のある子が無ければ null */
export function childSpan(parentKey: string, issues: Issue[]): { start: string; due: string } | null {
  const kids = issues.filter(i => i.parentKey === parentKey)
  const starts = kids.map(i => i.start ?? i.due).filter((d): d is string => !!d).sort()
  const dues = kids.map(i => i.due ?? i.start).filter((d): d is string => !!d).sort()
  return starts.length && dues.length ? { start: starts[0], due: dues[dues.length - 1] } : null
}

export function RowMenu({ x, y, targets, data, canOpen, onOpen, onEdit, onPerson, onPick, onUnlinkPred, onAddChild, onDuplicate, onFit, onComments, onClose }: {
  x: number; y: number; targets: Issue[]; data: PickData
  /** Backlogで開ける（1件で、スペースが分かる） */
  canOpen: boolean
  onOpen: () => void
  /** 編集画面を開く（1件のとき） */
  onEdit: () => void
  /** 担当者が抱えている課題を右に出す */
  /** ○○さんの抱えている課題（無ければ出さない） */
  onPerson?: (name: string) => void
  onPick: (kind: PickKind, v: PickValue) => void
  /** 先行課題を外す（predKey が null ならすべて）。属性を対応付けていなければ渡さない */
  onUnlinkPred?: (targets: Issue[], predKey: string | null) => void
  /** 子課題を追加（親課題とマイルストーンを入れて追加画面を開く） */
  onAddChild?: (parent: Issue) => void
  /** この課題を複製して追加画面を開く */
  onDuplicate?: (issue: Issue) => void
  /** 親の予定を子の予定（最小開始〜最大期限）に合わせる */
  onFit?: (parent: Issue, span: { start: string; due: string }) => void
  /** 最近のコメントを出す */
  onComments?: (issue: Issue) => void
  onClose: () => void
}) {
  const [sub, setSub] = useState<{ kind: SubKind; x: number; y: number; focus: boolean } | null>(null)
  const one = targets.length === 1 ? targets[0] : null
  // 子を持てるのは、親を持たない課題（Backlogは1階層まで）。合わせる先は子の予定の範囲
  const canHaveChild = !!one && !one.parentKey
  const span = one && data.issues.some(i => i.parentKey === one.key) ? childSpan(one.key, data.issues) : null
  const sameSpan = !!span && one?.start === span.start && one?.due === span.due
  // マウスを乗せて開くのは少し待つ（通りすぎるだけで開いてちらつかないように）
  const hover = useRef(0)
  useEffect(() => () => clearTimeout(hover.current), [])
  const openSub = (kind: SubKind, el: HTMLElement, focus: boolean) => {
    const r = el.getBoundingClientRect(), m = el.parentElement!.getBoundingClientRect(), w = pickWidth(kind)
    // 右に場所がなければ左に開く
    setSub({ kind, x: m.right - 2 + w + 8 > innerWidth ? m.left - w + 2 : m.right - 2, y: r.top - 6, focus })
  }
  const leave = () => {
    clearTimeout(hover.current)
    setSub(null)
  }
  const subItem = (kind: SubKind, icon: string, label: string) => (
    <div
      className={`o ${sub?.kind === kind ? 'on' : ''}`}
      role="menuitem"
      tabIndex={-1}
      aria-haspopup="menu"
      onMouseEnter={e => {
        const el = e.currentTarget
        clearTimeout(hover.current)
        hover.current = window.setTimeout(() => openSub(kind, el, false), 120)
      }}
      onMouseLeave={() => clearTimeout(hover.current)}
      onClick={e => {
        clearTimeout(hover.current)
        openSub(kind, e.currentTarget, true)
      }}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === 'ArrowRight') openSub(kind, e.currentTarget, true) }}
    >
      <i className={`ti ti-${icon}`} />
      {label}
      <i className="ti ti-chevron-right sub" />
    </div>
  )
  const plain = (f: () => void) => () => {
    onClose()
    f()
  }
  return (
    <Menu x={x} y={y} width={214} onClose={onClose}>
      <div className="t" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{one ? `${one.key} ${one.summary}` : `${targets.length}件を選択中`}</div>
      <div onMouseEnter={leave}>
        <MenuItem icon="edit" disabled={!one} onClick={plain(onEdit)}>編集…</MenuItem>
        <MenuItem icon="external-link" disabled={!canOpen} onClick={plain(onOpen)}>Backlogで開く</MenuItem>
        {onComments && <MenuItem icon="message-circle" disabled={!one} onClick={plain(() => onComments(one!))}>最近のコメント…</MenuItem>}
        {onAddChild && canHaveChild && <MenuItem icon="subtask" onClick={plain(() => onAddChild(one!))}>子課題を追加…</MenuItem>}
        {onDuplicate && one && <MenuItem icon="copy" onClick={plain(() => onDuplicate(one))}>複製して追加…</MenuItem>}
        {onFit && span && (
          <MenuItem icon="arrows-horizontal" disabled={sameSpan} note={`${md(span.start)}〜${md(span.due)}`} onClick={plain(() => onFit(one!, span))}>
            {sameSpan ? '子の予定と同じです' : '子の予定に合わせる'}
          </MenuItem>
        )}
        {one?.assignee && onPerson && <MenuItem icon="user-search" onClick={plain(() => onPerson(one.assignee!))}>{data.names.get(one.assignee) ?? one.assignee}さんの抱えている課題</MenuItem>}
      </div>
      <div className="sep" />
      {subItem('assignee', 'user', '担当者')}
      {subItem('status', 'circle-dashed', '状態')}
      {subItem('milestone', 'flag', 'マイルストーン')}
      {subItem('parent', 'hierarchy-2', '親課題')}
      <div onMouseEnter={leave}>
        <div className="sep" />
        <MenuItem icon="arrow-bar-up" disabled={!targets.some(t => t.parentKey)} onClick={plain(() => onPick('parent', null))}>親から外す</MenuItem>
      </div>
      {/* 先行課題が2件以上の1件だけは、どれを外すか横で選ぶ */}
      {onUnlinkPred && (one && one.predecessors.length >= 2 ? subItem('unpred', 'unlink', '先行課題を外す') : (
        <div onMouseEnter={leave}>
          <MenuItem icon="unlink" disabled={!targets.some(t => t.predecessors.length)} onClick={plain(() => onUnlinkPred(targets, one ? one.predecessors[0] : null))}>
            {one ? (one.predecessors.length ? `先行課題を外す（${one.predecessors[0]}）` : '先行課題を外す') : '先行課題をすべて外す'}
          </MenuItem>
        </div>
      ))}
      {sub && (
        <ValuePicker key={sub.kind} kind={sub.kind} x={sub.x} y={sub.y} focus={sub.focus} targets={targets} data={data}
          onPick={v => {
            onClose()
            if (sub.kind === 'unpred') onUnlinkPred?.(targets, v as string | null)
            else onPick(sub.kind, v)
          }} onClose={() => setSub(null)} />
      )}
    </Menu>
  )
}

/** 選択中の操作バー（モック gantt の .actionbar） */
/** fields：まとめて変えられるリストの属性（大区分など。ボタンを足す） */
/** projects：選んだ課題のプロジェクトの数。2つ以上ならまとめて変えられないことを出す */
export function ActionBar({ count, open, fields = [], projects = 1, onOpen, onClear }: { count: number; open: PickKind | null; fields?: { id: number; name: string }[]; projects?: number; onOpen: (k: PickKind, el: HTMLElement) => void; onClear: () => void }) {
  const a = (k: PickKind, icon: string, label: string) => (
    <a key={k} className={open === k ? 'hi' : ''} role="button" tabIndex={0} onClick={e => onOpen(k, e.currentTarget)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click() } }}>
      <i className={`ti ti-${icon}`} />
      {label}
    </a>
  )
  return (
    <div className="actionbar" role="toolbar" aria-label="選択中の課題">
      <span>{count}件を選択中</span>
      {projects > 1 ? (
        <em className="abnote"><i className="ti ti-info-circle" />{projects}つのプロジェクトの課題です。まとめて変えられるのは同じプロジェクトの課題だけです</em>
      ) : (
        <>
          {a('assignee', 'user', '担当者')}
          {a('status', 'circle-dashed', '状態')}
          {a('milestone', 'flag', 'マイルストーン')}
          {a('parent', 'hierarchy-2', '親を設定')}
          {fields.map(f => a(`cf:${f.id}`, 'list', f.name))}
        </>
      )}
      <a role="button" tabIndex={0} aria-label="選択を解除" title="選択を解除" onClick={onClear} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click() } }}><i className="ti ti-x" /></a>
    </div>
  )
}

/** ダイアログの共通：Escで閉じる、外側を押したら閉じる */
export function Dialog({ className, label, onCancel, hold, children }: {
  className: string; label: string; onCancel: () => void
  /** 'busy'＝保存中で閉じない。'dirty'＝入力があるので、外側を押しても閉じず、Escは確かめてから閉じる */
  hold?: 'busy' | 'dirty' | null
  children: ReactNode
}) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || hold === 'busy') return
      if (hold === 'dirty' && !confirm('入力した内容を捨てて閉じますか？')) return
      onCancel()
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [onCancel, hold])
  return (
    <div className="scrim" onPointerDown={e => { if (e.target === e.currentTarget && !hold) onCancel() }}>
      <div className={`dlg ${className}`} role="dialog" aria-modal="true" aria-label={label}>{children}</div>
    </div>
  )
}

/** 追加画面の内容を比べるための文字列（空の欄は、触っていないのと同じに扱う） */
function draftSig(d: Draft, hours: string, custom: Record<number, CustomValue>, other: Record<number, string>): string {
  const filled = (o: Record<number, CustomValue>) => Object.entries(o).filter(([, v]) => v.length).map(([k, v]) => [k, Array.isArray(v) ? [...v].sort() : v])
  return JSON.stringify([d.summary.trim(), (d.description ?? '').trim(), d.typeId, d.priority, d.assignee, d.milestoneId, d.parentKey, d.start, d.due, hours.trim(), filled(custom), filled(other)])
}

/** 課題を追加（モック add-issue）。作るのは onSubmit（Backlogにすぐ反映）。失敗はダイアログ内に出す */
export function AddIssueDialog({ projectName, projectKey, data, initial, initialCustom, onSubmit, onCancel }: {
  projectName: string; projectKey: string; data: PickData
  /** 最初から入れておく値（子課題を追加：親課題とマイルストーン、複製：元の課題の項目） */
  initial?: Partial<Draft>
  /** 最初から入れておくカスタム属性（子課題追加・複製時の区分など） */
  initialCustom?: Record<number, CustomValue>
  onSubmit: (d: Draft, keepOpen?: boolean) => Promise<string | null>
  onCancel: () => void
}) {
  const [d, setD] = useState<Draft>(() => ({ summary: '', typeId: data.meta.types[0]?.id ?? 0, priority: '中', assignee: null, milestoneId: null, parentKey: null, start: null, due: null, estimatedHours: null, ...initial }))
  const [hours, setHours] = useState(initial?.estimatedHours != null ? String(initial.estimatedHours) : '')
  // カスタム属性（選んだ種別で使うものだけ出す。必須は入れないと追加できない）
  const [custom, setCustom] = useState<Record<number, CustomValue>>(() => ({ ...initialCustom }))
  const [other, setOther] = useState<Record<number, string>>({})
  const [busy, setBusy] = useState<false | 'close' | 'more'>(false)
  const [err, setErr] = useState<string | null>(null)
  // 閉じるときに確かめるかは、開いたとき（続けて追加なら前の追加の直後）の内容と比べて決める
  const [base, setBase] = useState(() => draftSig(d, hours, custom, other))
  const sumRef = useRef<HTMLInputElement>(null)
  const parents = useMemo(() => data.issues.filter(i => !i.parentKey), [data.issues])
  const h = parseHours(hours)
  const bad = !d.summary.trim() ? '件名を入れてください'
    : /[\r\n]/.test(d.summary) ? '件名に改行は入れられません'
    : !d.typeId ? '種別を選んでください'
    : h === undefined ? '予定時間は数で入れてください（例：8、2.5）'
    : d.start && d.due && d.due < d.start ? '予定の終わりが始まりより前です'
    : missingRequired(data.fields, custom, d.typeId) ?? badNumber(data.fields, custom, d.typeId)
  const submit = async (keepOpen = false) => {
    if (bad || busy) return
    setBusy(keepOpen ? 'more' : 'close')
    setErr(null)
    const e = await onSubmit({ ...d, estimatedHours: h ?? null, custom: customDraftForm(data.fields, custom, other, d.typeId) }, keepOpen)
    setBusy(false)
    if (e) { setErr(e); return }
    if (keepOpen) {
      // マイルストーン・親課題・担当者・種別・属性はそのまま残し、件名と詳細だけ空にして次をすぐ入れられるようにする
      setD(x => ({ ...x, summary: '', description: '' }))
      setBase(draftSig({ ...d, summary: '', description: '' }, hours, custom, other))
      requestAnimationFrame(() => sumRef.current?.focus())
    }
  }
  const set = (p: Partial<Draft>) => setD(x => ({ ...x, ...p }))
  const dirty = draftSig(d, hours, custom, other) !== base
  return (
    <Dialog className="add" label="課題を追加" onCancel={onCancel} hold={busy ? 'busy' : dirty ? 'dirty' : undefined}>
      <form onSubmit={e => { e.preventDefault(); void submit(false) }}>
        <h3>課題を追加</h3>
        <p className="s">{projectName}（{projectKey}）に追加します。Backlogにすぐ反映されます。</p>
        <fieldset className="plain" disabled={!!busy}>
          <div className="row">
            <label htmlFor="ai-sum">件名<span className="req">*</span></label>
            <div className="inp"><input ref={sumRef} id="ai-sum" autoFocus value={d.summary} maxLength={255} onChange={e => set({ summary: e.target.value })} /></div>
          </div>
          <div className="row top">
            <label htmlFor="ai-desc">詳細</label>
            <textarea id="ai-desc" className="ta" rows={4} placeholder="詳細説明（任意）" value={d.description ?? ''} onChange={e => set({ description: e.target.value })} />
          </div>
          <div className="row">
            <label htmlFor="ai-type">種別<span className="req">*</span></label>
            <div className="pair">
              <select id="ai-type" className="dd" value={d.typeId} onChange={e => set({ typeId: Number(e.target.value) })}>
                {data.meta.types.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
              <label htmlFor="ai-prio" style={{ color: 'var(--tx2)' }}>優先度</label>
              <select id="ai-prio" className="dd" value={d.priority} onChange={e => set({ priority: e.target.value as Priority })}>
                {(Object.keys(PRIORITY_ID) as Priority[]).map(p => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>
          </div>
          <div className="row">
            <label htmlFor="ai-who">担当者</label>
            <select id="ai-who" className="dd" value={d.assignee ?? ''} onChange={e => set({ assignee: e.target.value || null })}>
              <option value="">未割当</option>
              {data.meta.users.map(u => <option key={u.id} value={u.name}>{u.name}</option>)}
            </select>
          </div>
          <div className="row">
            <label htmlFor="ai-ms">マイルストーン</label>
            <select id="ai-ms" className="dd" value={d.milestoneId ?? ''} onChange={e => set({ milestoneId: e.target.value ? Number(e.target.value) : null })}>
              <option value="">なし</option>
              {sortMs(data.milestones).map(m => <option key={m.id} value={m.id}>◆ {m.name}{m.due ? `（${md(m.due)}）` : ''}</option>)}
            </select>
          </div>
          <div className="row">
            <label htmlFor="ai-par">親課題</label>
            <select id="ai-par" className="dd" value={d.parentKey ?? ''} onChange={e => set({ parentKey: e.target.value || null })}>
              <option value="">なし</option>
              {parents.map(p => <option key={p.key} value={p.key}>{p.key} {p.summary}</option>)}
            </select>
          </div>
          <div className="row">
            <label htmlFor="ai-start">予定</label>
            <div className="pair">
              <input id="ai-start" type="date" className="dd" min="2000-01-01" max="2100-12-31" value={d.start ?? ''} onChange={e => set({ start: e.target.value || null })} />
              <span style={{ color: 'var(--tx3)' }}>〜</span>
              <input type="date" className="dd" aria-label="予定の終わり" min="2000-01-01" max="2100-12-31" value={d.due ?? ''} onChange={e => set({ due: e.target.value || null })} />
            </div>
          </div>
          <div className="row">
            <label htmlFor="ai-h">予定時間</label>
            <div className="pair">
              <div className="inp" style={{ flex: 'none', width: 90 }}>
                <input id="ai-h" inputMode="decimal" value={hours} onChange={e => setHours(e.target.value)} />
                <span style={{ marginLeft: 'auto', color: 'var(--tx3)' }}>h</span>
              </div>
            </div>
          </div>
          {data.fields.some(f => !f.applicableIssueTypes?.length || f.applicableIssueTypes.includes(d.typeId)) && <div className="grp-h">このプロジェクトの項目</div>}
          <CustomFields defs={data.fields} typeId={d.typeId} values={custom} other={other} prefix="ai"
            onChange={(id, x) => setCustom(c => ({ ...c, [id]: x }))} onOther={(id, x) => setOther(o => ({ ...o, [id]: x }))} />
          <div style={{ height: 8 }} />
          {(err || (bad && d.summary)) && <div className="formerr" role="alert">{err ?? bad}</div>}
        </fieldset>
        <div className="ft">
          <button type="button" className="btn" onClick={onCancel}>キャンセル</button>
          <button type="button" className="btn" disabled={!!bad || !!busy} title="同じ条件のまま続けて次の課題を追加" onClick={() => void submit(true)}>
            {busy === 'more' && <span className="spin-c sm" style={{ marginLeft: 0 }} />}
            {busy === 'more' ? '追加しています…' : '追加して次へ'}
          </button>
          <button type="submit" className="btn pri" disabled={!!bad || !!busy}>
            {busy === 'close' && <span className="spin-c sm" style={{ marginLeft: 0 }} />}
            {busy === 'close' ? '追加しています…' : '追加する'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

/**
 * マイルストーンの追加・編集。initial があれば編集（名前・日付・説明を直す。完了＝アーカイブ・削除もここから）
 * 返り値はうまくいかなかったときの理由（うまくいけば null。閉じるのは呼ぶ側）
 */
export function MilestoneDialog({ projectName, initial, issueCount = 0, onSubmit, onArchive, onDelete, onCancel }: {
  projectName: string
  initial?: { name: string; start: string; due: string; description: string }
  /** このマイルストーンが付いている課題の数（削除の確認に出す） */
  issueCount?: number
  onSubmit: (d: { name: string; start: string; due: string; description: string }) => Promise<string | null>
  onArchive?: () => Promise<string | null>
  onDelete?: () => Promise<string | null>
  onCancel: () => void
}) {
  const editing = !!initial
  const [d, setD] = useState(initial ?? { name: '', start: '', due: '', description: '' })
  const [busy, setBusy] = useState<false | 'save' | 'archive' | 'delete'>(false)
  const [err, setErr] = useState<string | null>(null)
  /** 削除の確認中 */
  const [confirmDel, setConfirmDel] = useState(false)
  const bad = !d.name.trim() ? '名前を入れてください' : d.start && d.due && d.due < d.start ? '期日が開始日より前です' : null
  const changed = !initial || d.name !== initial.name || d.start !== initial.start || d.due !== initial.due || d.description !== initial.description
  const run = async (kind: 'save' | 'archive' | 'delete', f: () => Promise<string | null>) => {
    if (busy) return
    setBusy(kind)
    setErr(null)
    const e = await f()
    setBusy(false)
    if (e) setErr(e)
  }
  const submit = async () => {
    if (bad || !changed) return
    await run('save', () => onSubmit(d))
  }
  const set = (p: Partial<typeof d>) => setD(x => ({ ...x, ...p }))
  const title = editing ? 'マイルストーンを編集' : 'マイルストーンを追加'
  return (
    <Dialog className="add ms" label={title} onCancel={onCancel} hold={busy ? 'busy' : (editing ? changed : !!(d.name || d.description)) ? 'dirty' : undefined}>
      <form onSubmit={e => { e.preventDefault(); void submit() }}>
        <h3>{title}</h3>
        <p className="s">{editing ? `${projectName}のマイルストーンです。Backlogにすぐ反映されます。` : `${projectName}に追加します。Backlogにすぐ反映されます。`}</p>
        <fieldset className="plain" disabled={!!busy || confirmDel}>
          <div className="row">
            <label htmlFor="ms-name">名前<span className="req">*</span></label>
            <input id="ms-name" className="dd" autoFocus maxLength={255} value={d.name} onChange={e => set({ name: e.target.value })} />
          </div>
          <div className="row">
            <label htmlFor="ms-start">開始日</label>
            <div className="pair">
              <input id="ms-start" type="date" className="dd" min="2000-01-01" max="2100-12-31" value={d.start} onChange={e => set({ start: e.target.value })} />
            </div>
          </div>
          <div className="row">
            <label htmlFor="ms-due">期日</label>
            <div className="pair">
              <input id="ms-due" type="date" className="dd" min="2000-01-01" max="2100-12-31" value={d.due} onChange={e => set({ due: e.target.value })} />
            </div>
          </div>
          <div className="row top">
            <label htmlFor="ms-desc">説明</label>
            <textarea id="ms-desc" className="ta cf" rows={3} maxLength={10000} placeholder="（任意）" value={d.description} onChange={e => set({ description: e.target.value })} />
          </div>
          <div style={{ height: 8 }} />
          {(err || (bad && d.name)) && <div className="formerr" role="alert">{err ?? bad}</div>}
        </fieldset>
        {confirmDel ? (
          // 削除は元に戻せないので、もう一度確かめる
          <div className="ft">
            <span className="chg bad" role="alert">削除すると元に戻せません。{issueCount ? `付いている課題${issueCount}件からも外れます。` : ''}</span>
            <button type="button" className="btn" disabled={!!busy} autoFocus onClick={() => setConfirmDel(false)}>やめる</button>
            <button type="button" className="btn danger" disabled={!!busy} onClick={() => onDelete && void run('delete', onDelete)}>
              {busy === 'delete' && <span className="spin-c sm" style={{ marginLeft: 0 }} />}
              {busy === 'delete' ? '削除しています…' : '削除する'}
            </button>
          </div>
        ) : (
          <div className="ft">
            {editing && (onArchive || onDelete) && (
              <span className="left">
                {onArchive && (
                  <button type="button" className="btn" disabled={!!busy || changed}
                    title={changed ? '直した内容を保存するか元に戻してから完了にしてください' : 'Backlogでアーカイブにします（Backlogで戻せます）。ガント・大線表には出なくなります'}
                    onClick={() => void run('archive', onArchive)}>
                    {busy === 'archive' ? <span className="spin-c sm" style={{ marginLeft: 0 }} /> : <i className="ti ti-archive" />}完了にする
                  </button>
                )}
                {onDelete && <button type="button" className="btn ghost-danger" disabled={!!busy} onClick={() => setConfirmDel(true)}><i className="ti ti-trash" />削除…</button>}
              </span>
            )}
            <button type="button" className="btn" onClick={onCancel}>キャンセル</button>
            <button type="submit" className="btn pri" disabled={!!bad || !!busy || !changed}>
              {busy === 'save' && <span className="spin-c sm" style={{ marginLeft: 0 }} />}
              {editing ? (busy === 'save' ? '保存しています…' : '保存する') : (busy === 'save' ? '追加しています…' : '追加する')}
            </button>
          </div>
        )}
      </form>
    </Dialog>
  )
}

/** 条件の項目 */
/** f:<属性ID> はリストの属性（大区分など） */
/** 条件のチップ（ガント・大線表の条件の行） */
const ALL_STATUS: StatusName[] = ['未対応', '処理中', '処理済み', '完了']
export function condChips(f: Filters, names: Map<string, string>, msNames: Map<number, string>, lists: ListField[] = []): { id: FilterId; label: string; value: string }[] {
  const out: { id: FilterId; label: string; value: string }[] = []
  if (f.assignees) out.push({ id: 'assignee', label: '担当者', value: f.assignees.map(a => names.get(a) ?? a).join(', ') })
  if (f.statuses) {
    const rest = ALL_STATUS.filter(s => s !== '完了')
    const base = f.statuses.length === rest.length && rest.every(s => f.statuses!.includes(s)) ? '完了以外' : f.statuses.join(', ')
    out.push({ id: 'status', label: '状態', value: base + (f.doneThisWeek ? ' + 完了(直近7日)' : '') })
  }
  if (f.milestones) out.push({ id: 'milestone', label: 'マイルストーン', value: f.milestones.map(id => (id === 0 ? 'なし' : msNames.get(id) ?? '（削除済み）')).join(', ') })
  if (f.types) out.push({ id: 'type', label: '種別', value: f.types.join(', ') })
  for (const [id, vs] of Object.entries(f.attrs ?? {})) {
    if (!vs?.length) continue
    out.push({ id: `f:${Number(id)}`, label: lists.find(x => String(x.id) === id)?.name ?? '（消えた属性）', value: vs.map(v => v || '未設定').join(', ') })
  }
  if (f.keyword?.trim()) out.push({ id: 'keyword', label: 'キーワード', value: f.keyword.trim() })
  if (f.missing?.length) out.push({ id: 'missing', label: '入力もれ', value: f.missing.map(m => MISSING_LABEL[m]?.replace(/なし$/, '') ?? m).join(', ') })
  if (f.sort) out.push({ id: 'sort', label: 'ソート', value: `${SORT_LABEL[f.sort.key]} ${f.sort.asc ? '↑' : '↓'}` })
  return out
}

export type CondKind = 'assignee' | 'status' | 'milestone' | 'type' | 'keyword' | 'missing' | 'sort' | `f:${number}`

/** 「＋条件」のメニュー（モック cond-add）。項目にマウスを乗せると横に選択肢（チェックで複数） */
export function CondMenu({ x, y, anchor, initial, filters, me, data, types, lists = [], issues = [], noSort = false, onChange, onClose }: {
  x: number; y: number; anchor?: HTMLElement; initial?: CondKind; filters: Filters; me: string; data: PickData; types: string[]
  /** 条件にできるリストの属性（大区分など） */
  lists?: ListField[]
  /** 選択肢にない値（消した選択肢など）も選べるよう、今の課題 */
  issues?: Issue[]
  /** 並べ替えを出さない（大線表） */
  noSort?: boolean
  onChange: (p: Partial<Filters>) => void; onClose: () => void
}) {
  const [sub, setSub] = useState<{ kind: CondKind; y: number } | null>(initial ? { kind: initial, y: 0 } : null)
  const listRef = useRef<HTMLDivElement>(null)
  // 横に開く一覧：長いときは画面に収まるよう上へずらし、中をスクロール。選択肢が多ければ検索欄を出す
  const subRef = useRef<HTMLDivElement>(null)
  const [q, setQ] = useState('')
  useEffect(() => setQ(''), [sub?.kind])
  useLayoutEffect(() => {
    const el = subRef.current
    if (!el || !sub) return
    el.style.transform = ''
    const max = innerHeight - 24
    el.style.maxHeight = `${max}px`
    const r = el.getBoundingClientRect()
    const over = r.top + Math.min(el.scrollHeight, max) - (innerHeight - 12)
    if (over > 0) el.style.transform = `translateY(${-Math.min(over, r.top - 12)}px)`
  }, [sub, q])
  const search = (n: number, label: string) => n > 8 && (
    <input className="kw" autoFocus value={q} placeholder={`${label}を検索（% で何文字でも）`} onChange={e => setQ(e.target.value)} onKeyDown={e => e.stopPropagation()} />
  )
  const hit = (text: string) => likeMatch(text, q)
  const none = (n: number) => n === 0 && q.trim() && <div className="t">見つかりません</div>
  // 最初から開く項目（チップを押したとき）は、その項目の高さに合わせる
  useEffect(() => {
    if (!initial || !listRef.current) return
    const el = listRef.current.querySelector<HTMLElement>(`[data-k="${initial}"]`)
    if (el) setSub({ kind: initial, y: el.offsetTop - 6 })
  }, [initial])
  const set = (kind: CondKind) => {
    switch (kind) {
      case 'assignee': return !!filters.assignees
      case 'status': return !!filters.statuses
      case 'milestone': return !!filters.milestones
      case 'type': return !!filters.types
      case 'keyword': return !!filters.keyword?.trim()
      case 'missing': return !!filters.missing?.length
      default: return kind.startsWith('f:') && !!filters.attrs?.[kind.slice(2)]?.length
    }
  }
  const item = (kind: CondKind, icon: string, label: string, note?: string) => (
    <div key={kind} data-k={kind} className={`o ${sub?.kind === kind ? 'on' : ''}`} role="menuitem" aria-haspopup="menu"
      onMouseEnter={e => setSub({ kind, y: e.currentTarget.offsetTop - 6 })} onClick={e => setSub({ kind, y: e.currentTarget.offsetTop - 6 })}>
      <i className={`ti ti-${icon}`} />
      {label}
      {note ? <em>{note}</em> : set(kind) ? <em>設定中</em> : <i className="ti ti-chevron-right sub" />}
    </div>
  )
  /** チェックの付け外し（全部外したら条件なし） */
  const toggle = <T,>(cur: T[] | null | undefined, v: T): T[] | null => {
    const base = cur ?? []
    const next = base.includes(v) ? base.filter(x => x !== v) : [...base, v]
    return next.length ? next : null
  }
  const ck = (on: boolean, body: ReactNode, onClick: () => void, key: string) => (
    <div key={key} className="o" role="menuitemcheckbox" aria-checked={on} onClick={onClick}>
      <span className={`ck ${on ? 'on' : ''}`} />
      {body}
    </div>
  )
  let panel: ReactNode = null
  if (sub) {
    const k = sub.kind
    if (k === 'assignee') {
      const people = ['自分', '未割当', ...data.meta.users.map(u => u.name).filter(n => n !== me)]
      const shown = people.filter(hit)
      panel = (<><div className="t">担当者（どれかに当たる）</div>{search(people.length, '担当者')}{shown.map(p => ck(!!filters.assignees?.includes(p), p === '未割当' ? <span className="dim">未割当</span> : p, () => onChange({ assignees: toggle(filters.assignees, p) }), p))}{none(shown.length)}</>)
    } else if (k === 'status') {
      panel = (
        <>
          <div className="t">状態（どれかに当たる）</div>
          {data.meta.statuses.map(s => ck(!!filters.statuses?.includes(s.name), <span className="st" style={statusStyle({ status: s.name, statusColor: s.color })}>{s.name}</span>, () => onChange({ statuses: toggle(filters.statuses, s.name) }), s.name))}
          <div className="sep" />
          {ck(filters.doneThisWeek, '直近7日に完了した課題も出す', () => onChange({ doneThisWeek: !filters.doneThisWeek }), 'dtw')}
        </>
      )
    } else if (k === 'milestone') {
      panel = (
        <>
          <div className="t">マイルストーン（どれかに当たる）</div>
          {search(data.milestones.length, 'マイルストーン')}
          {sortMs(data.milestones).filter(m => hit(m.name)).map(m => ck(!!filters.milestones?.includes(m.id), <><span className="ms">◆</span>{m.name}</>, () => onChange({ milestones: toggle(filters.milestones, m.id) }), String(m.id)))}
          {ck(!!filters.milestones?.includes(0), <span className="dim">マイルストーンなし</span>, () => onChange({ milestones: toggle(filters.milestones, 0) }), '0')}
        </>
      )
    } else if (k === 'type') {
      panel = (<><div className="t">種別（どれかに当たる）</div>{search(types.length, '種別')}{types.filter(hit).map(t => ck(!!filters.types?.includes(t), t, () => onChange({ types: toggle(filters.types, t) }), t))}{!types.length && <div className="t">種別のある課題がありません</div>}</>)
    } else if (k === 'missing') {
      panel = (
        <>
          <div className="t">入力もれ（どれかに当たる）</div>
          {(Object.keys(MISSING_LABEL) as Missing[]).map(m => ck(!!filters.missing?.includes(m), MISSING_LABEL[m], () => onChange({ missing: toggle(filters.missing, m) }), m))}
          <div className="note">状態の条件と組み合わせると、入れ忘れを探せます（例：処理中 ＋ 実績開始日なし）</div>
        </>
      )
    } else if (k.startsWith('f:')) {
      const id = k.slice(2), f = lists.find(x => String(x.id) === id)
      const cur = filters.attrs?.[id] ?? []
      // 選択肢の順。選択肢にない値（消した選択肢など）は後ろに
      const extra = [...new Set(issues.flatMap(i => { const v = i.attrs?.[Number(id)]; return v && !f?.items.includes(v) ? [v] : [] }))].sort((a, b) => a.localeCompare(b, 'ja'))
      const vals = [...(f?.items ?? []), ...extra]
      const pick = (v: string) => {
        const next = cur.includes(v) ? cur.filter(x => x !== v) : [...cur, v]
        const rest = { ...(filters.attrs ?? {}) }
        if (next.length) rest[id] = next
        else delete rest[id]
        onChange({ attrs: Object.keys(rest).length ? rest : null })
      }
      panel = (
        <>
          <div className="t">{f?.name ?? '属性'}（どれかに当たる）</div>
          {search(vals.length, f?.name ?? '値')}
          {vals.filter(hit).map(v => ck(cur.includes(v), v, () => pick(v), v))}
          {ck(cur.includes(''), <span className="dim">未設定</span>, () => pick(''), '')}
        </>
      )
    } else if (k === 'keyword') {
      panel = (
        <>
          <div className="t">件名・課題キーに含む</div>
          <input className="kw" autoFocus value={filters.keyword ?? ''} placeholder="例：API" onChange={e => onChange({ keyword: e.target.value || null })} />
        </>
      )
    } else {
      const cur = filters.sort
      panel = (
        <>
          <div className="t">並べ替え</div>
          {(Object.keys(SORT_LABEL) as SortKey[]).map(s => (
            <div key={s} className="o" role="menuitemradio" aria-checked={cur?.key === s} onClick={() => onChange({ sort: { key: s, asc: cur?.key === s ? cur.asc : true } })}>
              {SORT_LABEL[s]}
              {cur?.key === s && <i className="ti ti-check cur" />}
            </div>
          ))}
          <div className="sep" />
          <div className={`o ${cur ? '' : 'off'}`} onClick={() => cur && onChange({ sort: { ...cur, asc: !cur.asc } })}>
            <i className={`ti ti-sort-${cur?.asc === false ? 'descending' : 'ascending'}`} />
            {cur?.asc === false ? '降順（新しい順）' : '昇順（古い順）'}
            <em>切り替え</em>
          </div>
        </>
      )
    }
  }
  return (
    <Menu x={x} y={y} width={188} anchor={anchor} onClose={onClose}>
      <div ref={listRef} style={{ position: 'relative' }}>
        <div className="t">条件を足す</div>
        {item('assignee', 'user', '担当者')}
        {item('status', 'circle-dashed', '状態')}
        {item('milestone', 'flag', 'マイルストーン')}
        {item('type', 'tag', '種別')}
        {lists.map(f => item(`f:${f.id}`, 'list-details', f.name))}
        {item('keyword', 'search', 'キーワード')}
        {item('missing', 'calendar-off', '入力もれ')}
        <div className="sep" />
        {!noSort && item('sort', 'arrows-sort', '並べ替え', filters.sort ? `${SORT_LABEL[filters.sort.key]} ${filters.sort.asc ? '↑' : '↓'}` : undefined)}
        {sub && (
          <div ref={subRef} className="colmenu subp" style={{ top: sub.y, width: sub.kind === 'keyword' ? 220 : 212 }} onPointerDown={e => e.stopPropagation()}>
            {panel}
          </div>
        )}
      </div>
    </Menu>
  )
}

/** 表示を保存（モック save-view） */
export function SaveViewPop({ x, y, anchor, current, onSave, onClose, note = '今の条件・並べ替え・列・表示単位を' }: { x: number; y: number; anchor?: HTMLElement; current: string | null; onSave: (name: string) => void; onClose: () => void; note?: string }) {
  const [name, setName] = useState(current ?? '')
  const ok = name.trim().length > 0
  return (
    <Menu x={x} y={y} width={280} anchor={anchor} onClose={onClose} className="pop savev">
      <form onSubmit={e => { e.preventDefault(); if (ok) { onSave(name.trim()); onClose() } }}>
        <h5>表示を保存</h5>
        <div className="inp"><input autoFocus value={name} maxLength={40} placeholder="表示の名前" onChange={e => setName(e.target.value)} /></div>
        <p>{note}、左メニューの「保存した表示」に足します。同じ名前なら上書きします。</p>
        <div className="ft">
          <button type="button" className="btn" onClick={onClose}>やめる</button>
          <button type="submit" className="btn pri" disabled={!ok}>保存</button>
        </div>
      </form>
    </Menu>
  )
}
