// ガントの本体：表（課題の列）＋時間軸上のバー。画面に入る行と範囲だけ描く（仮想化）
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { type Day, toDay, fmtMD } from '../lib/date.ts'
import { shortKey } from '../lib/names.ts'
import { offCols, PPD, type Range, type Zoom } from '../lib/timeline.ts'
import { actualSpan, bizDays, forecast, planSpan, slip } from '../lib/bars.ts'
import type { Row } from '../lib/tree.ts'
import type { Gaps } from '../lib/gaps.ts'
import type { Issue, Milestone, Priority } from '../lib/types.ts'
import { diffCell, isCustomCol, type ColId } from '../lib/columns.ts'
import { kidsOf } from '../lib/rollup.ts'
import { earnedDay, progressOf, zigDay } from '../lib/masterplan.ts'
import type { Edge, Kind } from '../lib/shift.ts'

/** 行の高さ（モックと同じ） */
export const RH = 32
export const GH = 30
/** 子を持つ親（まとめ行）の高さ。子より低くして見分けやすくする（括弧だけなので低くても読める） */
export const SH = 26
/** まとめの1段ぶんの字下げ（見出しの開閉の印と同じ幅） */
const SUB_W = 20
/** 行の外側に余分に描く量(px) */
const OVERSCAN = 240

/** Backlogの標準の状態の色（Backlogの画面と同じ色相にそろえる） */
// 色は theme.css の変数（明るい・暗いで切り替わる）
const STATUS_HUE: Record<string, string> = { 未対応: 'var(--st-open)', 処理中: 'var(--st-run)', 処理済み: 'var(--st-fixed)', 完了: 'var(--st-closed)' }

/** 状態の色。標準の4つはBacklogと同じ色、スペースで追加した状態はBacklogに設定された色 */
export function statusHue(is: Pick<Issue, 'status' | 'statusColor'>): string {
  return STATUS_HUE[is.status] ?? (/^#[0-9a-f]{6}$/i.test(is.statusColor ?? '') ? is.statusColor! : 'var(--st-other)')
}

/** 状態のラベル：その色を薄く敷き、文字は同じ色を暗くする */
export function statusStyle(is: Pick<Issue, 'status' | 'statusColor'>): { background: string; color: string } {
  // Backlogと同じく、状態の色で塗って白い文字
  return { background: statusHue(is), color: '#fff' }
}

/** 予定バーの色：Backlogと同じく状態の色そのもの（薄めない） */
export function planStyle(is: Pick<Issue, 'status' | 'statusColor'>): React.CSSProperties {
  const col = statusHue(is)
  return { ['--bc' as string]: col, ['--bt' as string]: col }
}

/** 表の列。check（チェック欄）と name（件名）は常に出す */
export interface Col { id: ColId | 'check' | 'name'; label: string; width: number }

/** ドラッグ中の移動先（課題キー → 新しい予定の期間） */
export interface DragPreview { edge: Edge; items: Map<string, { kind: Kind; start: Day; end: Day }> }

/** 優先度は色ではなく濃さで表す（赤は遅れの意味に取っておく） */
const PRIO: Record<Priority, React.CSSProperties> = { 高: { color: 'var(--tx)', fontWeight: 600 }, 中: { color: 'var(--tx2)' }, 低: { color: 'var(--tx3)' } }

interface Props {
  rows: Row[]
  /** マイルストーンの期日（縦線）。省くとマイルストーンの行から */
  msDays?: Day[]
  /** スケジュールの気づき（期日越えの部分・予定なし・未割当） */
  gaps?: Gaps
  /** 強調中のマイルストーンの期日（その縦線を太くする） */
  msHl?: Day | null
  /** 強調するマイルストーン（見出しの◆をクリック）。その課題の行を強調し、ほかを薄く */
  hlMs?: number | null
  cols: Col[]
  tableW: number
  axis: Range
  zoom: Zoom
  today: Day
  /** スクロール位置と見えている大きさ（時間軸部分の幅） */
  view: { left: number; top: number; width: number; height: number }
  overlay: boolean
  showForecast: boolean
  names: Map<string, string>
  /** マイルストーンIDから名前 */
  msNames: Map<number, string>
  selected: ReadonlySet<string>
  onToggleSelect: (key: string, shift?: boolean) => void
  onToggleCollapse: (id: string) => void
  /** ドラッグ中なら移動先 */
  drag: DragPreview | null
  /** 保存できなかった課題（行を赤く示す） */
  failed?: ReadonlySet<string>
  /** 予定バーを押した（edge：中央なら move、両端なら start / end） */
  onBarDown: (e: React.PointerEvent, issue: Issue, edge: Edge) => void
  /** 予定日のない課題の行で、時間軸を押した（day＝押した日）。ドラッグで予定を引く */
  onDrawDown?: (e: React.PointerEvent, issue: Issue, day: Day) => void
  /** 予定を引いている課題と、その範囲 */
  drawing?: { key: string; a: Day; b: Day } | null
  // ───── 編集（なければ編集できない表示だけ。出力したHTMLなど） ─────
  /** 編集中のセル（枠を付ける。工数はその場で入力） */
  editing?: EditingCell | null
  /** 担当・状態・マイルストーン・工数のセルを押した */
  onCellClick?: (e: React.MouseEvent, issue: Issue, col: EditCol, sum: boolean) => void
  /** 変えられる課題か（読み込み中・登録外のプロジェクトの課題は変えない）。なし＝すべて */
  editable?: (issue: Issue) => boolean
  /** 工数の入力を確定した（入力のまま。数かどうかは受け取る側で見る） */
  onHoursCommit?: (issue: Issue, est: string, act: string) => void
  onEditEnd?: () => void
  /** 行の右クリック */
  onRowMenu?: (e: React.MouseEvent, issue: Issue) => void
  /** キー・件名のセルを押した（行のドラッグの始まり） */
  onRowGrab?: (e: React.PointerEvent, issue: Issue) => void
  /** バーの右端の丸を押した（先行課題をドラッグでつなぐ） */
  onLinkDown?: (e: React.PointerEvent, issue: Issue) => void
  /** この課題の行が見える位置へ（AI相談の課題キーのリンク）。n は同じ課題をもう一度押したときも動かすための番号 */
  reveal?: { key: string; n: number } | null
  /** reveal の課題の行の上端（縦）と予定バーの左端（横。予定日が無ければ null） */
  onReveal?: (top: number, left: number | null) => void
  /** 矢印の右クリック（選んでいる課題につながる矢印だけ。外すメニュー） */
  onDepMenu?: (e: React.MouseEvent, pred: string, succ: string) => void
  /** 行のドラッグ中：持ち上げた行と、置き先（課題キーかマイルストーン行のID） */
  lifted?: ReadonlySet<string>
  dropOn?: string | null
  /** 詳細・コメントを見る（行にマウスを乗せると件名の右にアイコン）。anchor は押したアイコン */
  onQuickView?: (issue: Issue, anchor: HTMLElement) => void
  /** Backlogで開く（行にマウスを乗せると件名の右にアイコン） */
  onOpenIssue?: (issue: Issue) => void
  /** 課題の編集画面を開く（キー・件名・バーのダブルクリック） */
  onEdit?: (issue: Issue) => void
  /** マイルストーンの編集画面を開く（見出しのダブルクリック・右クリック・鉛筆） */
  onEditMs?: (m: Milestone) => void
  /** マイルストーンの見出しの◆を押した（ドラッグで期日を動かす） */
  onMsDown?: (e: React.PointerEvent, m: Milestone) => void
  /** ◆をドラッグ中：そのマイルストーンと、動かした先の期日 */
  msDrag?: { projectKey: string; id: number; day: Day } | null
}

/** その場で編集できる列 */
export type EditCol = 'assignee' | 'status' | 'milestone' | 'hours'
export interface EditingCell { key: string; col: EditCol; part?: 'est' | 'act' }

/** 渡すものが変わらなければ描き直さない（ドラッグ中、カーソル横の表示だけ動くとき） */
export const GanttBody = memo(function GanttBody(p: Props) {
  const { rows, cols, tableW, axis, zoom, today, view } = p
  const ppd = PPD[zoom]
  const tw = (axis.end - axis.start + 1) * ppd
  const x = (d: Day) => (d - axis.start) * ppd
  const w = (s: Day, e: Day) => (e - s + 1) * ppd

  // 行の位置
  const layout = useMemo(() => {
    let y = 0
    const tops: number[] = []
    const at = new Map<string, number>()
    const hs: number[] = []
    for (const r of rows) {
      tops.push(y)
      if (r.kind === 'issue') at.set(r.issue.key, y)
      // マイルストーンの行もまとめ行と同じ低さ
      const h = r.kind === 'ms' ? SH : r.kind !== 'issue' ? GH : r.sum || kidsOf(r.issue) !== undefined ? SH : RH
      hs.push(h)
      y += h
    }
    // まとめの見出しの中の課題は、その見出しの名前の位置まで下げる（px）。
    // まとめ方の見出しの下は段ごとに一段ずつ（1段目の下でも見出しの名前より下げる）、マイルストーンの見出しは◆のぶん
    // （区分がないプロジェクトでは課題がマイルストーンの見出しのすぐ下に来るので、ここでも下げる）
    const sub: number[] = []
    let inSub = 0
    for (const r of rows) {
      if (r.kind !== 'issue') inSub = r.kind === 'ms' ? SUB_W : r.kind === 'grp' ? (r.depth + 1) * SUB_W : 0
      sub.push(inSub)
    }
    return { tops, hs, sub, height: y, at, hOf: new Map(rows.flatMap((r, i) => (r.kind === 'issue' ? [[r.issue.key, hs[i]] as const] : []))) }
  }, [rows])

  // 見せた課題の行をしばらく光らせる（どこに移ったか分かるように）
  const [flash, setFlash] = useState<string | null>(null)
  useEffect(() => {
    if (!flash) return
    const t = setTimeout(() => setFlash(null), 2600)
    return () => clearTimeout(t)
  }, [flash])
  useEffect(() => {
    if (!p.reveal || !p.onReveal) return
    const top = layout.at.get(p.reveal.key)
    if (top == null) return
    setFlash(null)
    requestAnimationFrame(() => setFlash(p.reveal!.key))
    const is = rows.find(r => r.kind === 'issue' && r.issue.key === p.reveal!.key)
    const sp = is?.kind === 'issue' ? planSpan(is.issue) : null
    p.onReveal(top, sp ? x(sp.start) : null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.reveal])

  // 見えている範囲（縦は行、横は日）
  const y0 = view.top - 44 - OVERSCAN, y1 = view.top + view.height + OVERSCAN
  const x0 = view.left - OVERSCAN, x1 = view.left + view.width + OVERSCAN
  const offs = useMemo(() => offCols(axis, zoom), [axis, zoom])
  // マイルストーンの期日の縦線：渡されていればそれ（まとめ方に関係なくいつも）、なければマイルストーンの行から
  const msDues = (p.msDays ?? rows.flatMap(r => (r.kind === 'ms' && r.milestone?.due ? [toDay(r.milestone.due)] : []))).filter(d => d >= axis.start && d <= axis.end)

  const [hoverRow, setHoverRow] = useState<string | null>(null)
  // 強調するマイルストーンの課題（子が当たれば親も）
  const hlKeys = useMemo(() => {
    if (p.hlMs == null) return null
    const out = new Set<string>()
    for (const r of rows) if (r.kind === 'issue' && r.issue.milestoneId === p.hlMs) {
      out.add(r.issue.key)
      if (r.issue.parentKey) out.add(r.issue.parentKey)
    }
    return out
  }, [rows, p.hlMs])
  // まとめの行（マイルストーン・区分）にも強調を付ける（閉じていてもどこが当たるか分かるように）
  const hlCls = (hit: boolean) => (p.hlMs == null ? '' : hit ? 'mshl' : 'msdim')
  const [tip, setTip] = useState<{ issue: Issue; x: number; y: number } | null>(null)
  // 選んだ課題からたどれる先行・後続（たどった先も。表示中の課題の中で）。選んだ課題自身も含む。つながりがなければ null
  const links = useMemo(() => {
    const preds = new Map<string, string[]>(), succs = new Map<string, string[]>()
    const add = (m: Map<string, string[]>, k: string, v: string) => { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]) }
    for (const r of rows) if (r.kind === 'issue') for (const k of r.issue.predecessors) { add(preds, r.issue.key, k); add(succs, k, r.issue.key) }
    return [preds, succs] as const
  }, [rows])
  const chain = useMemo(() => {
    if (!p.selected.size) return null
    const out = new Set<string>(p.selected)
    // 上流（先行）と下流（後続）は別々にたどる（先行の後続＝兄弟までは広げない）
    for (const m of links) {
      const todo = [...p.selected]
      for (let k = todo.pop(); k !== undefined; k = todo.pop()) for (const n of m.get(k) ?? []) if (!out.has(n)) { out.add(n); todo.push(n) }
    }
    return out.size > p.selected.size ? out : null
  }, [links, p.selected])

  // 先行→後続の矢印（両方が表示されているときだけ）。行・軸が変わったときだけ計算する
  const depPaths = useMemo(() => {
    const out: { key: string; pred: string; succ: string; d: string; hot: boolean; mx: number; my: number; y0: number; y1: number }[] = []
    const byKey = new Map<string, Issue>()
    for (const r of rows) if (r.kind === 'issue') byKey.set(r.issue.key, r.issue)
    for (const succ of byKey.values()) {
      const sp = planSpan(succ)
      if (!sp) continue
      for (const k of succ.predecessors) {
        const pred = byKey.get(k)
        const pp = pred && planSpan(pred)
        if (!pp) continue
        // 重ね表示では予定の枠の上辺を避けて、行の中ほどから出入りする
        // 低いまとめ行は行の中ほど
        const dyOf = (key: string) => (layout.hOf.get(key) === SH ? SH / 2 : p.overlay ? 16 : 11)
        const ax = tableW + x(pp.end) + ppd, ay = layout.at.get(k)! + dyOf(k)
        const bx = tableW + x(sp.start), by = layout.at.get(succ.key)! + dyOf(succ.key)
        // 後続が先行より右なら、先行の終わりのすぐ右で縦に降りて後続の行へ。そうでなければ後続の行の上を回る
        const pts: [number, number][] = bx - 8 >= ax + 6
          ? [[ax, ay], [ax + 6, ay], [ax + 6, by], [bx - 2, by]]
          : [[ax, ay], [ax + 6, ay], [ax + 6, by - 16], [bx - 8, by - 16], [bx - 8, by], [bx - 2, by]]
        // 先行課題の期限が後続の開始と重なる（越える）なら強調（ふだんは線を引かず、後続のバーの左端に印）
        out.push({ key: `${k}>${succ.key}`, pred: k, succ: succ.key, d: rounded(pts), hot: pp.end >= sp.start, mx: bx, my: layout.at.get(succ.key)!, y0: Math.min(ay, by - 16), y1: Math.max(ay, by) })
      }
    }
    return out
    // x は axis・ppd から決まる
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, layout, axis, ppd, tableW, p.overlay])
  // 見えている縦範囲に掛かる矢印だけ描く。選んでいる課題・マウスを乗せた課題につながる矢印だけ濃く、ほかは薄く
  // 逆向き（先行が終わる前に後続が始まる）はいつも濃い赤で引き、後続のバーの左端にも赤い印
  const focus = (k: string) => k === hoverRow || p.selected.has(k)
  const seen = depPaths.filter(a => a.y1 >= y0 && a.y0 <= y1)
  const deps = seen.flatMap(a => {
    const on = a.hot || focus(a.pred) || focus(a.succ) || (!!chain?.has(a.pred) && chain.has(a.succ))
    const line = <path key={a.key} d={a.d} fill="none" className={on ? 'on' : ''} style={{ stroke: a.hot ? 'var(--late)' : 'var(--dep)' }} strokeWidth={on ? 1.8 : 1.2} markerEnd={`url(#${a.hot ? 'ahot' : 'ah'})`} />
    // 選んでいる課題につながる矢印だけ、右クリックで外せる（ほかの矢印はバーの操作のじゃまをしないよう素通し）
    if (!p.onDepMenu || !(p.selected.has(a.pred) || p.selected.has(a.succ))) return [line]
    return [line, <path key={`${a.key}h`} d={a.d} className="dephit" onMouseEnter={() => setHoverRow(a.succ)} onContextMenu={e => p.onDepMenu!(e, a.pred, a.succ)}><title>{`${a.pred} → ${a.succ}（右クリックで外す）`}</title></path>]
  })
  // 逆向きの印は後続ごとに1つ（先行が複数あればまとめて出す）
  const lateMarks = new Map<string, { x: number; y: number; preds: string[] }>()
  for (const a of seen) if (a.hot) {
    const m = lateMarks.get(a.succ)
    if (m) m.preds.push(a.pred)
    else lateMarks.set(a.succ, { x: a.mx, y: a.my, preds: [a.pred] })
  }

  /** 閉じているまとめ（区分・親課題）の帯：大線表と同じ。予定の範囲・済んだ分・マイルストーンの期日を越えた分 */
  const sumBand = (list: Issue[], sp: { start: Day; end: Day }, label: string) => {
    // 閉じているときは大線表と同じまとめの帯：予定の範囲・済んだ分・マイルストーンの期日を越えた分
    const pr = progressOf(list)
    const at = pr >= 1 ? sp.end + 1 : sp.start > today ? sp.start : earnedDay(list, today) ?? zigDay(sp.start, sp.end, pr, today)
    const fill = Math.max(0, Math.min(x(at), x(sp.end + 1)) - x(sp.start))
    const ovs: { from: Day; to: Day }[] = []
    for (const i of list) {
      const d = p.gaps?.over.get(i.key), ps = planSpan(i)
      if (d !== undefined && ps && ps.end > d) ovs.push({ from: Math.max(d + 1, ps.start), to: ps.end })
    }
    ovs.sort((a, b) => a.from - b.from)
    const mg: { from: Day; to: Day }[] = []
    for (const o of ovs) { const l = mg.at(-1); if (l && o.from <= l.to + 1) l.to = Math.max(l.to, o.to); else mg.push({ ...o }) }
    return (
      <>
        <div className="gsum" style={{ left: x(sp.start), width: w(sp.start, sp.end) }} title={`${label}　${fmtMD(sp.start)}〜${fmtMD(sp.end)}　済み ${Math.round(pr * 100)}%`} />
        {fill > 0 && <div className="gsum pg" style={{ left: x(sp.start), width: fill, borderRadius: pr >= 1 ? 4 : undefined }} />}
        {mg.map(o => <div key={o.from} className="gsum ov" style={{ left: x(o.from), width: w(o.from, o.to) }} title="マイルストーンの期日を越えて予定が引かれています" />)}
      </>
    )
  }
  const rowEls: ReactNode[] = []
  rows.forEach((r, i) => {
    const top = layout.tops[i], h = layout.hs[i]
    if (top + h < y0 || top > y1) return
    if (r.kind === 'proj') {
      rowEls.push(
        <div key={r.id} className="rw grp proj" style={{ top, width: tableW + tw }}>
          <div className="cols">
            <div className="c" style={{ width: cols[0].width, textAlign: 'center' }}>
              <i className={`ti ti-chevron-${r.collapsed ? 'right' : 'down'} tog`} style={{ color: 'var(--tx3)' }} onClick={() => p.onToggleCollapse(r.id)} />
            </div>
            <div className="c name" style={{ width: cols.slice(1).reduce((a, c) => a + c.width, 0) }}>
              <span className="pdot" style={{ background: r.color }} />&nbsp; {r.name}
              <span style={{ color: 'var(--tx3)', fontWeight: 400 }}>&nbsp; {r.count}件</span>
            </div>
          </div>
          <div className="tl" style={{ width: tw }} />
        </div>
      )
      return
    }
    if (r.kind === 'ms') {
      const m = r.milestone
      const dragging = m && p.msDrag && p.msDrag.id === m.id && p.msDrag.projectKey === m.projectKey ? p.msDrag : null
      const due = dragging ? dragging.day : m?.due ? toDay(m.due) : null
      const sps = r.collapsed ? r.issues.map(planSpan).filter(x => x != null) : []
      const sp = sps.length ? { start: Math.min(...sps.map(x => x.start)), end: Math.max(...sps.map(x => x.end)) } : null
      rowEls.push(
        <div key={r.id} className={`rw grp ms ${p.dropOn === r.id ? 'drop' : ''} ${hlCls(r.milestone?.id === p.hlMs)}`} data-ms={r.id} style={{ top, width: tableW + tw, height: h }}>
          <div className="cols">
            <div className="c" style={{ width: cols[0].width, textAlign: 'center' }}>
              <i className={`ti ti-chevron-${r.collapsed ? 'right' : 'down'} tog`} style={{ color: 'var(--tx3)' }} onClick={() => p.onToggleCollapse(r.id)} />
            </div>
            <div className="c name" style={{ width: cols.slice(1).reduce((a, c) => a + c.width, 0) }}
              onDoubleClick={m && p.onEditMs ? () => p.onEditMs!(m) : undefined}
              onContextMenu={m && p.onEditMs ? e => { e.preventDefault(); p.onEditMs!(m) } : undefined}>
              {m && p.onEditMs && (
                <i className="ti ti-pencil opn msed" role="button" tabIndex={0} title="マイルストーンを編集（名前・日付・説明・完了・削除）"
                  onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); p.onEditMs!(m) }} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); p.onEditMs!(m) } }} />
              )}
              {r.milestone ? (
                <>
                  <span style={{ color: 'var(--ms)' }}>◆</span>&nbsp; {r.milestone.name}
                  <span style={{ color: 'var(--tx3)', fontWeight: 400 }}>&nbsp; {due === null ? '期日なし' : `期日 ${fmtMD(due)}`} · {r.count}件</span>
                </>
              ) : (
                <>
                  <span style={{ color: 'var(--line2)' }}>◇</span>&nbsp; <span style={{ color: 'var(--tx2)' }}>マイルストーンなし</span>
                  <span style={{ color: 'var(--tx3)', fontWeight: 400 }}>&nbsp; · {r.count}件</span>
                </>
              )}
            </div>
          </div>
          <div className="tl" style={{ width: tw }}>
            {sp && r.collapsed && sumBand(r.issues, sp, r.milestone?.name ?? 'マイルストーンなし')}
            {due !== null && (
              <div className={`dia ${p.onMsDown ? 'grab' : ''} ${dragging ? 'on' : ''}`} style={{ left: x(due) + ppd / 2 - 5, top: h / 2 - 5 }}
                title={p.onMsDown ? 'ドラッグで期日を動かす（ダブルクリックで編集）' : undefined}
                onPointerDown={m && p.onMsDown ? e => p.onMsDown!(e, m) : undefined}
                onDoubleClick={m && p.onEditMs ? () => p.onEditMs!(m) : undefined} />
            )}
            {dragging && <div className="msdate" style={{ left: x(dragging.day) + ppd / 2 + 10, top: h / 2 - 9 }}>期日 {fmtMD(dragging.day)}</div>}
          </div>
        </div>
      )
      return
    }
    if (r.kind === 'grp') {
      // まとめ方の見出し：名前・件数、時間軸は中の課題全体の期間の括弧
      const sps = r.issues.map(planSpan).filter(x => x != null)
      const sp = sps.length ? { start: Math.min(...sps.map(x => x.start)), end: Math.max(...sps.map(x => x.end)) } : null
      rowEls.push(
        <div key={r.id} className={`rw grp ${r.depth ? 'grp2' : ''} ${hlCls(r.issues.some(i => i.milestoneId === p.hlMs))}`} style={{ top, width: tableW + tw }}>
          <div className="cols">
            <div className="c" style={{ width: cols[0].width, textAlign: 'center' }}>
              {!r.depth && <i className={`ti ti-chevron-${r.collapsed ? 'right' : 'down'} tog`} style={{ color: 'var(--tx3)' }} onClick={() => p.onToggleCollapse(r.id)} />}
            </div>
            <div className="c name" style={{ width: cols.slice(1).reduce((a, c) => a + c.width, 0) }}>
              {/* 3段目は2段目の名前の位置まで下げる */}
              {r.depth > 1 && <span style={{ display: 'inline-block', width: (r.depth - 1) * SUB_W, flex: 'none' }} />}
              {r.depth > 0 && <i className={`ti ti-chevron-${r.collapsed ? 'right' : 'down'} tog`} style={{ color: 'var(--tx3)', margin: '0 4px 0 2px' }} onClick={() => p.onToggleCollapse(r.id)} />}
              <span style={r.none ? { color: 'var(--tx2)', fontWeight: 400 } : undefined}>{r.label}</span>
              <span style={{ color: 'var(--tx3)', fontWeight: 400 }}>&nbsp; · {r.count}件</span>
            </div>
          </div>
          <div className="tl" style={{ width: tw }}>
            {sp && !r.collapsed && <div className="b p par gb" style={{ left: x(sp.start), width: w(sp.start, sp.end) }} title={`${r.label}　${fmtMD(sp.start)}〜${fmtMD(sp.end)}`} />}
            {sp && r.collapsed && sumBand(r.issues, sp, r.label)}
          </div>
        </div>
      )
      return
    }
    const is = r.issue
    const sel = p.selected.has(is.key)
    const ps = planSpan(is), ac = actualSpan(is, today)
    const fc = p.showForecast ? forecast(is, today) : null
    // 子を持つ親（日付は子から計算したもの）。親自身の予定・実績・見込みは出さず、子の範囲の括弧だけ
    const kids = kidsOf(is)
    const parent = r.sum || kids !== undefined
    // 親の括弧は重ね表示でも括弧のまま。実績は括弧の下に置く（括弧と重ならないように）
    const ov = p.overlay && !parent
    const onBar = (e: React.MouseEvent) => setTip({ issue: is, x: e.clientX, y: top })
    const bars: ReactNode[] = []
    if (ps) {
      // 予定の色は状態の色（Backlogと同じ）
      const cls = parent ? 'b p par' : p.overlay ? 'b po' : 'b p'
      const kl = parent && r.collapsed ? r.kids : undefined
      if (kl?.length) bars.push(<span key="p" onMouseEnter={onBar} onMouseLeave={() => setTip(null)}>{sumBand(kl, ps, is.summary)}</span>)
      else bars.push(<div key="p" className={cls} style={{ left: x(ps.start), width: w(ps.start, ps.end), ...planStyle(is) }} onMouseEnter={onBar} onMouseLeave={() => setTip(null)} />)
      // マイルストーンの期日を越えた部分は色を変える（期日の翌日〜期限）
      const od = parent ? undefined : p.gaps?.over.get(is.key)
      if (od !== undefined && od < ps.end) {
        const s0 = Math.max(od + 1, ps.start)
        bars.push(<div key="ov" className={`${cls} over`} style={{ left: x(s0), width: w(s0, ps.end), ...(s0 === ps.start ? { borderRadius: 4 } : {}) }} />)
      }
    }
    // 近いマイルストーンの課題で予定がない：◆の手前に札
    const np = !ps && !parent ? p.gaps?.noPlan.get(is.key) : undefined
    if (np !== undefined && np >= axis.start && np <= axis.end) {
      bars.push(<span key="np" className="nopl" style={{ left: x(np) - 4 }} title={`マイルストーンの期日（${fmtMD(np)}）が近いのに、開始日・期限日がありません`}>予定なし</span>)
    }
    if (ac && !parent) {
      const cls = `b ${ov ? 'ao' : 'a'} ${ac.late ? 'late' : ''} ${ac.running ? 'run' : ''}`
      bars.push(<div key="a" className={cls} style={{ left: x(ac.start), width: w(ac.start, ac.end) }} onMouseEnter={onBar} onMouseLeave={() => setTip(null)} />)
    }
    if (fc?.draw && !parent) {
      bars.push(<div key="f" className={`fc ${ov ? 'ov' : ''}`} style={{ left: x(fc.draw.start), width: w(fc.draw.start, fc.draw.end) }} onMouseEnter={onBar} onMouseLeave={() => setTip(null)} />)
    }
    // 件名はバーに重ねず、予定・実績・見込みのうち一番右の端の後ろに置く（予実の2本と重なって読みにくくならないように）
    const ends = (parent ? [ps?.end] : [ps?.end, ac?.end, fc?.draw?.end]).filter((d): d is Day => d != null)
    if (ends.length) {
      // 丸（先行課題をつなぐ）が出る行は、件名を丸の分だけ右へずらす
      const lk = !!p.onLinkDown && !!ps
      // マイルストーンの期日を越えていれば、件名の前に何日越えたかを赤字で添える
      const od2 = parent || !ps ? undefined : p.gaps?.over.get(is.key)
      bars.push(<span key="lb" className={`blab ${ov ? 'ov' : ''} ${lk ? 'lk' : ''}`} style={{ left: x(Math.max(...ends)) + ppd + 6 }}>{od2 !== undefined && ps && <b className="overd">期日+{ps.end - od2}日</b>}{is.summary}</span>)
    }
    // 予定日のない課題：時間軸のどこでも、押してドラッグすると予定を引ける
    if (!ps && !parent && !is.start && !is.due && p.onDrawDown && (!p.editable || p.editable(is))) {
      const dr = p.drawing?.key === is.key ? p.drawing : null
      if (dr) bars.push(<div key="dg" className="ghost draw" style={{ left: x(Math.min(dr.a, dr.b)), width: w(Math.min(dr.a, dr.b), Math.max(dr.a, dr.b)), top: 5 }} />)
      bars.push(
        <div key="dr" className="hit draw" style={{ left: 0, width: tw }} title="ドラッグで予定（開始日〜期限日）を引く"
          onPointerDown={e => {
            setTip(null)
            const r = e.currentTarget.getBoundingClientRect()
            p.onDrawDown!(e, is, axis.start + Math.floor((e.clientX - r.left) / ppd))
          }} />
      )
    }
    if (ps) {
      // つかむ範囲：予定の期間 × 行の高さ（細いバーでもつかめるように）。両端はつまみ（開始・期限だけ変える）
      const W = w(ps.start, ps.end)
      bars.push(
        <div
          key="h"
          className="hit"
          style={{ left: x(ps.start), width: W }}
          onPointerDown={e => {
            // 押したらツールチップは閉じる（離した後に動かす前の日付が残らないように）
            setTip(null)
            p.onBarDown(e, is, ((e.target as HTMLElement).dataset.edge as Edge | undefined) ?? 'move')
          }}
          onMouseEnter={onBar}
          onMouseLeave={() => setTip(null)}
          onDoubleClick={p.onEdit && (e => { if (!(e.target as HTMLElement).dataset.edge) p.onEdit!(is) })}
        >
          {is.start && is.due && W >= 16 && !parent && (!p.editable || p.editable(is)) && (
            <>
              <i className="hdl l" data-edge="start" />
              <i className="hdl r" data-edge="end" />
            </>
          )}
        </div>
      )
      // 右端の丸：ドラッグして後続にする課題へ離すと、つなぐ（先行課題）。行にマウスを乗せたときだけ出す
      if (p.onLinkDown) {
        bars.push(<i key="ln" className="lnkh" style={{ left: x(ps.end) + ppd + 2, top: (h === SH ? SH / 2 : p.overlay ? 16 : 11) - 7 }} title="ドラッグして、後続にする課題へつなぐ（先行課題）"
          onPointerDown={e => { setTip(null); p.onLinkDown!(e, is) }} />)
      }
      // ドラッグ中：元の位置を点線、移動先を半透明のゴースト。端のドラッグでは予定バーそのものを伸び縮みさせて見せる
      const pv = p.drag?.items.get(is.key)
      if (pv) {
        if (pv.kind === 'main' && p.drag!.edge !== 'move') {
          const box = p.overlay ? { from: { top: 5, height: 22 }, rsz: { top: 6, height: 20 } } : { from: { top: 3, height: 16 }, rsz: { top: 4, height: 14 } }
          bars.push(<div key="gf" className="from" style={{ left: x(ps.start), width: W, ...box.from }} />)
          bars.push(<div key="gr" className={`rsz ${p.drag!.edge === 'start' ? 'l' : ''}`} style={{ left: x(pv.start), width: w(pv.start, pv.end), ...box.rsz }}><i /></div>)
        } else {
          bars.push(<div key="gf" className="from" style={{ left: x(ps.start), width: W, top: 5 }} />)
          bars.push(<div key="gg" className={`ghost ${pv.kind === 'succ' ? 'succ' : ''}`} style={{ left: x(pv.start), width: w(pv.start, pv.end), top: 5 }} />)
        }
      }
    }
    const name = (
      <>
        {/* 子は親の件名（開閉の印の後ろ）よりさらに一段下げる。同じ位置だと親と見分けにくい */}
        {(r.depth === 1 || layout.sub[i] > 0) && <span style={{ display: 'inline-block', width: (r.depth === 1 ? 34 : 0) + layout.sub[i], flex: 'none' }} />}
        {r.childCount > 0 && (
          <i className={`ti ti-chevron-${r.collapsed ? 'right' : 'down'} tog`} style={{ color: 'var(--tx3)', marginRight: 3 }} onClick={() => p.onToggleCollapse(is.key)} />
        )}
        <span>{is.summary}</span>
        {parent && (r.childCount || kids) ? <span className="kids"> · 子{r.childCount || kids}件</span> : null}
      </>
    )
    // 予定（上段）と実績（下段）の2行。実績が予定より遅ければ赤
    const two = (top: string, bottom: string, bad: boolean) => (
      <span className="two">
        <span>{top}</span>
        <span className={bad ? 'bad' : ''}>{bottom || '\u00a0'}</span>
      </span>
    )
    const editingHere = (c: EditCol) => p.editing?.key === is.key && p.editing.col === c
    const cell = (id: Col['id']): ReactNode => {
      switch (id) {
        case 'check': return <span className="ck" onClick={e => p.onToggleSelect(is.key, e.shiftKey)} />
        case 'key': return <span className="key" title={is.key}>{shortKey(is.key)}</span>
        case 'name': return (
          <>
            {name}
            {(p.onQuickView || p.onOpenIssue) && hoverRow === is.key && !p.lifted?.size && (
              // 押しても行のドラッグや編集画面は始めない
              <span className="ropn">
                {p.onQuickView && (
                  <i className="ti ti-file-text opn" role="button" tabIndex={0} title="詳細・コメントを見る（Space）" aria-label="詳細・コメントを見る"
                    onPointerDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}
                    onClick={e => { e.stopPropagation(); p.onQuickView!(is, e.currentTarget) }}
                    onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); p.onQuickView!(is, e.currentTarget) } }} />
                )}
                {p.onOpenIssue && (
                  <i className="ti ti-external-link opn" role="button" tabIndex={0} title="Backlogで開く" aria-label="Backlogで開く"
                    onPointerDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}
                    onClick={e => { e.stopPropagation(); p.onOpenIssue!(is) }}
                    onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); p.onOpenIssue!(is) } }} />
                )}
              </span>
            )}
          </>
        )
        case 'assignee': return is.assignee ? <span className="nm" title={is.assignee}>{p.names.get(is.assignee)}</span>
          : p.gaps?.noAssignee.has(is.key) && !parent ? <span className="unas" title="マイルストーンの期日が近いのに、担当者がいません">未割当</span> : null
        case 'status': return <span className="st" style={statusStyle(is)}>{is.status}</span>
        case 'hours':
          if (editingHere('hours') && p.onHoursCommit) return <HoursEdit issue={is} part={p.editing!.part ?? 'est'} onCommit={p.onHoursCommit} onCancel={p.onEditEnd!} />
          return two(r.est === null ? '' : (r.sum ? 'Σ' : '') + r.est, r.act === null ? '' : String(r.act), r.act !== null && r.est !== null && r.act > r.est)
        case 'start': return ps ? two(fmtMD(ps.start), ac ? fmtMD(ac.start) : '', !!ac && ac.start > ps.start) : null
        case 'end': return ps ? two(fmtMD(ps.end), ac?.ended ? fmtMD(ac.end) : '', !!ac?.ended && ac.end > ps.end) : null
        case 'diff': {
          const d = diffCell(is, today)
          return <span style={d.tone === 'late' ? { color: 'var(--late)' } : d.tone === 'muted' ? { color: 'var(--tx3)' } : undefined}>{d.text}</span>
        }
        case 'milestone': {
          const n = is.milestoneId === null ? '' : p.msNames.get(is.milestoneId)
          return <span style={{ color: 'var(--tx2)' }} title={n}>{n}</span>
        }
        case 'type': return <span style={{ color: 'var(--tx2)' }}>{is.issueType}</span>
        case 'category': return <span style={{ color: 'var(--tx2)' }}>{is.categories.join(', ')}</span>
        case 'priority': return is.priority && <span style={PRIO[is.priority]}>{is.priority}</span>
        default: {
          // カスタム属性の列（'f:<属性の名前>'）
          const v = isCustomCol(id) ? is.cf?.[id.slice(2)] : undefined
          return v ? <span style={{ color: 'var(--tx2)' }} title={v}>{v}</span> : null
        }
      }
    }
    rowEls.push(
      <div
        key={is.key}
        data-key={is.key}
        className={`rw ${parent ? 'sumrow' : ''} ${sel ? 'sel' : ''} ${hoverRow === is.key && !sel ? 'hov' : ''} ${r.dim ? 'dim' : ''} ${p.failed?.has(is.key) ? 'fail' : ''} ${p.lifted?.has(is.key) ? 'lift' : ''} ${p.dropOn === is.key ? 'drop' : ''} ${chain?.has(is.key) && !sel ? 'chain' : ''} ${hlKeys ? (hlKeys.has(is.key) ? 'mshl' : 'msdim') : ''} ${flash === is.key ? 'flash' : ''}`}
        style={{ top, width: tableW + tw, height: h }}
        onMouseEnter={() => setHoverRow(is.key)}
        onMouseLeave={() => setHoverRow(null)}
        onContextMenu={p.onRowMenu && (e => p.onRowMenu!(e, is))}
      >
        <div className="cols">
          {cols.map(c => {
            // 変えられない課題のセルも押せる（押すと理由を出す）。行のドラッグはしない
            const can = !p.editable || p.editable(is)
            const ec = (c.id === 'assignee' || c.id === 'status' || c.id === 'milestone' || c.id === 'hours') && p.onCellClick ? c.id : null
            const grab = (c.id === 'key' || c.id === 'name') && p.onRowGrab && can
            const ed = ec !== null && editingHere(ec)
            return (
              <div
                key={c.id}
                className={`c ${ed ? 'edit' : ''} ${grab ? 'drag' : ''}`}
                style={{ width: c.width, ...(c.id === 'check' ? { textAlign: 'center' } : {}), ...(c.id === 'name' ? { position: 'relative' } : {}) }}
                onClick={ec && !ed ? e => p.onCellClick!(e, is, ec, r.sum) : undefined}
                onPointerDown={grab ? e => { if (!(e.target as HTMLElement).closest('.tog, .opn')) p.onRowGrab!(e, is) } : undefined}
                onDoubleClick={(c.id === 'key' || c.id === 'name') && p.onEdit ? e => { if (!(e.target as HTMLElement).closest('.tog, .opn')) p.onEdit!(is) } : undefined}
              >
                {cell(c.id)}
              </div>
            )
          })}
        </div>
        <div className="tl" style={{ width: tw }}>{bars}</div>
      </div>
    )
  })

  return (
    <div className="gbody" style={{ width: Math.floor(tableW + tw), height: layout.height }}>
      {/* 土日・祝日・マイルストーン期日の縦線（行の背景の上、バーの下） */}
      <div className="bglayer" style={{ left: tableW, width: tw }}>
        {offs.filter(o => o.x + o.w >= x0 && o.x <= x1).map(o => (
          <div key={o.x} className={o.holiday ? 'holcol' : 'wkcol'} style={{ left: o.x, width: o.w }} />
        ))}
        {msDues.map((d, i) => <div key={i} className={`msline ${d === p.msHl ? 'on' : ''}`} style={{ left: x(d) + ppd / 2 }} />)}
      </div>
      {rowEls}
      <svg className="dep" width="10" height="10">
        <defs>
          <marker id="ah" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto"><path d="M0,0 L7,3.5 L0,7 z" style={{ fill: 'var(--dep)' }} /></marker>
          <marker id="ahot" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto"><path d="M0,0 L7,3.5 L0,7 z" style={{ fill: 'var(--late)' }} /></marker>
        </defs>
        {deps}
      </svg>
      {[...lateMarks].map(([k, m]) => (
        <div key={k} className="deplate" style={{ left: m.x - 5, top: m.y + (p.overlay ? 8 : 5) }} title={`${m.preds.join('・')} が終わる前に始まります`} />
      ))}
      {today >= axis.start && today <= axis.end && <div className="today" style={{ left: tableW + x(today) + ppd / 2 }} />}
      {tip && !p.drag && <Tooltip {...tip} today={today} showForecast={p.showForecast} view={view} tableW={tableW} />}
    </div>
  )
})

/** バーのツールチップ（予定・実績・終了の差・見込み） */
function Tooltip({ issue: is, x, y, today, showForecast, view, tableW }: { issue: Issue; x: number; y: number; today: Day; showForecast: boolean; view: Props['view']; tableW: number }) {
  const ps = planSpan(is), ac = actualSpan(is, today), fc = showForecast ? forecast(is, today) : null
  const span = (s: Day, e: Day) => `${fmtMD(s)} 〜 ${fmtMD(e)}（${bizDays(s, e)}営業日）`
  const diff = (n: number) => (n > 0 ? `予定より +${n}営業日` : n < 0 ? `予定より ${n}営業日` : '予定どおり')
  // マウス位置の少し左・行の下に出す。画面の下端に近ければ行の上に出す
  const box = document.querySelector('.gscroll')?.getBoundingClientRect()
  const left = Math.max(view.left + tableW + 8, x - (box?.left ?? 0) + view.left - 20)
  const below = y + RH + 4
  const top = below + 110 > view.top + view.height - 44 ? y - 104 : below
  return (
    <div className="tip" style={{ left, top, pointerEvents: 'none' }}>
      <b>{is.key} {is.summary}</b>
      <br />
      <span className="k">予定</span>&nbsp; {ps ? span(ps.start, ps.end) : '未設定'}
      <br />
      <span className="k">実績</span>&nbsp; {ac ? (ac.running ? `${fmtMD(ac.start)} 〜（進行中）` : !ac.ended ? `${fmtMD(ac.start)} 〜（終了日の入力なし）` : span(ac.start, ac.end)) : '未着手'}
      {ac?.ended && ps && (
        <>
          <br />
          <span className="k">終了</span>&nbsp; <span className={slip(ps.end, ac.end) > 0 ? 'r' : ''}>{diff(slip(ps.end, ac.end))}</span>
        </>
      )}
      {fc && ps && (
        <>
          <br />
          <span className="k">見込み</span>&nbsp; {fmtMD(fc.end)} 終了 <span className={slip(ps.end, fc.end) > 0 ? 'r' : ''}>（{diff(slip(ps.end, fc.end))}）</span>
        </>
      )}
    </div>
  )
}

/** 工数のその場入力（上段＝予定、下段＝実績）。Enterで確定、Escでやめる、外を押しても確定 */
function HoursEdit({ issue, part, onCommit, onCancel }: { issue: Issue; part: 'est' | 'act'; onCommit: (i: Issue, est: string, act: string) => void; onCancel: () => void }) {
  const [est, setEst] = useState(issue.estimatedHours == null ? '' : String(issue.estimatedHours))
  const [act, setAct] = useState(issue.actualHours == null ? '' : String(issue.actualHours))
  const box = useRef<HTMLSpanElement>(null)
  const done = useRef(false)
  const commit = () => {
    if (done.current) return
    done.current = true
    onCommit(issue, est, act)
  }
  const key = (e: React.KeyboardEvent) => {
    e.stopPropagation()
    if (e.key === 'Enter') commit()
    if (e.key === 'Escape') {
      done.current = true
      onCancel()
    }
  }
  // 右横に操作のヒント（モック edit-hours）。表の外にはみ出すので画面に固定して置く
  const [hint, setHint] = useState<{ left: number; top: number } | null>(null)
  useLayoutEffect(() => {
    const c = box.current?.closest('.c')?.getBoundingClientRect()
    if (c) setHint({ left: c.right + 8, top: c.top + 2 })
  }, [])
  return (
    <span className="two" ref={box} onBlur={e => { if (!box.current?.contains(e.relatedTarget as Node)) commit() }}>
      {hint && (
        <span className="dragpill hhint" style={hint}>
          <span>上段 予定 ／ 下段 実績（h）</span>
          <span className="dim">Enter 保存　Esc やめる</span>
        </span>
      )}
      <input aria-label="予定時間（h）" inputMode="decimal" value={est} autoFocus={part === 'est'} onChange={e => setEst(e.target.value)} onKeyDown={key} onFocus={e => e.target.select()} />
      <input aria-label="実績時間（h）" inputMode="decimal" value={act} autoFocus={part === 'act'} onChange={e => setAct(e.target.value)} onKeyDown={key} onFocus={e => e.target.select()} />
    </span>
  )
}

/** 直角に折れる線の角を丸める（たどりやすいように） */
function rounded(pts: [number, number][], r = 4): string {
  let d = `M${pts[0][0]} ${pts[0][1]}`
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i - 1], [cx, cy] = pts[i], [nx, ny] = pts[i + 1]
    const k = Math.min(r, Math.hypot(cx - px, cy - py) / 2, Math.hypot(nx - cx, ny - cy) / 2)
    const ux = Math.sign(cx - px), uy = Math.sign(cy - py), vx = Math.sign(nx - cx), vy = Math.sign(ny - cy)
    d += ` L${cx - ux * k} ${cy - uy * k} Q${cx} ${cy} ${cx + vx * k} ${cy + vy * k}`
  }
  const [lx, ly] = pts[pts.length - 1]
  return `${d} L${lx} ${ly}`
}
