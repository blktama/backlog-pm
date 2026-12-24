// 課題の編集画面（Backlogで変えられる項目をまとめて変える）と、カスタム属性の入力欄（追加の画面でも使う）
import { useEffect, useMemo, useState } from 'react'
import type { BCustomField } from '../lib/backlog.ts'
import { applies, changedForm, checkFields, fieldsOf, hasOther, isMulti, type CustomValue, type IssueFields } from '../lib/issueform.ts'
import { actualFor, canParent, PRIORITY_ID } from '../lib/edit.ts'
import { errorText, parseKeys } from '../lib/backlog.ts'
import { predCandidates } from '../lib/preds.ts'
import type { Issue } from '../lib/types.ts'
import { openIssue, projectMeta, saveIssue, today, type Choice, type EditChoices } from '../store/data.ts'
import { Dialog, sortMs, type PickData } from './Edit.tsx'
import { fmtMD, toDay, toIso } from '../lib/date.ts'

const md = (iso: string | null) => (iso ? fmtMD(toDay(iso)) : '')

/** 複数を選ぶ欄：選んだものを並べ、押すとチェックの一覧を開く */
function MultiPick({ id, label, items, value, onChange }: { id: string; label: string; items: Choice[]; value: string[]; onChange: (v: string[]) => void }) {
  const names = items.filter(x => value.includes(String(x.id))).map(x => x.name)
  return (
    <details className="mpick" id={id}>
      <summary className="dd" aria-label={label}>{names.length ? names.join('、') : <span style={{ color: 'var(--tx3)' }}>なし</span>}</summary>
      <div className="mlist">
        {items.length === 0 && <div style={{ color: 'var(--tx3)', padding: '4px 2px' }}>選択肢がありません</div>}
        {items.map(x => (
          <label key={x.id}>
            <input type="checkbox" checked={value.includes(String(x.id))}
              onChange={e => onChange(e.target.checked ? [...value, String(x.id)] : value.filter(v => v !== String(x.id)))} />
            {x.name}
          </label>
        ))}
      </div>
    </details>
  )
}

/** カスタム属性の入力欄（その種別で使うものだけ）。必須には * を付ける */
export function CustomFields({ defs, typeId, values, other, onChange, onOther, prefix, skip = [] }: {
  defs: BCustomField[]; typeId: number
  values: Record<number, CustomValue>; other: Record<number, string>
  onChange: (id: number, v: CustomValue) => void; onOther: (id: number, v: string) => void
  /** 入力欄のIDの頭（ラベルと結ぶ） */
  prefix: string
  /** 出さない属性（別の欄で入れるもの） */
  skip?: number[]
}) {
  const list = defs.filter(f => applies(f, typeId) && !skip.includes(f.id))
  if (!list.length) return null
  return (
    <>
      {list.map(f => {
        const id = `${prefix}-cf${f.id}`
        const v = values[f.id] ?? (isMulti(f) ? [] : '')
        const s = typeof v === 'string' ? v : ''
        const items = f.items ?? []
        return (
          <div key={f.id} className={`row ${f.typeId === 2 ? 'top' : ''}`}>
            <label htmlFor={id} title={f.description || undefined}>{f.name}{f.required && <span className="req">*</span>}</label>
            <div className="pair">
              {f.typeId === 2 ? <textarea id={id} className="ta cf" rows={3} value={s} onChange={e => onChange(f.id, e.target.value)} />
                : f.typeId === 4 ? <input id={id} type="date" className="dd" min="2000-01-01" max="2100-12-31" value={s} onChange={e => onChange(f.id, e.target.value)} />
                : f.typeId === 5 || f.typeId === 8 ? (
                  <select id={id} className="dd" value={s} onChange={e => onChange(f.id, e.target.value)}>
                    <option value="">{f.required ? '選んでください' : 'なし'}</option>
                    {items.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
                  </select>
                )
                : isMulti(f) ? <MultiPick id={id} label={f.name} items={items} value={Array.isArray(v) ? v : []} onChange={x => onChange(f.id, x)} />
                : <div className="inp"><input id={id} inputMode={f.typeId === 3 ? 'decimal' : undefined} value={s} onChange={e => onChange(f.id, e.target.value)} /></div>}
              {hasOther(f) && <div className="inp" style={{ flex: 'none', width: 140 }}><input aria-label={`${f.name}（その他）`} placeholder="その他" value={other[f.id] ?? ''} onChange={e => onOther(f.id, e.target.value)} /></div>}
            </div>
          </div>
        )
      })}
    </>
  )
}

/** 課題の編集画面。開くたびにBacklogから読み直し、保存では変えた項目だけを送る */
export function EditIssueDialog({ issueKey, data, onClose, onSaved, onOpenBacklog }: { issueKey: string; data: PickData; onClose: () => void; onSaved?: (issueKey: string) => void; onOpenBacklog?: () => void }) {
  const [loaded, setLoaded] = useState<{ before: IssueFields; choices: EditChoices } | { error: string } | null>(null)
  const [v, setV] = useState<IssueFields | null>(null)
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const projectKey = issueKey.slice(0, issueKey.lastIndexOf('-'))

  useEffect(() => {
    let alive = true
    void openIssue(issueKey).then(r => {
      if (!alive) return
      if (!r.ok) { setLoaded({ error: errorText(r.error) }); return }
      const before = fieldsOf(r.raw, r.choices.defs)
      setLoaded({ before, choices: r.choices })
      setV(before)
    })
    return () => { alive = false }
  }, [issueKey])

  const m = projectMeta(projectKey)
  const self = data.issues.find(i => i.key === issueKey)
  // 親課題の候補：Backlogは1階層まで（親を持たない課題で、自分の子を持つ課題は親を持てない）
  // 先行課題の候補（同じプロジェクト）。入力のたびに作り直さないように
  const sameProject = useMemo(() => data.issues.filter(i => i.projectKey === projectKey), [data.issues, projectKey])
  const parents = useMemo(() => (self ? data.issues.filter(p => canParent(self, p, data.issues)) : []), [self, data.issues])
  const ready = loaded && 'before' in loaded ? loaded : null
  const defs = ready?.choices.defs ?? []
  const form = ready && v ? changedForm(ready.before, v, defs, comment) : {}
  const changed = Object.keys(form).filter(k => k !== 'comment')
  const bad = v ? checkFields(v, defs) : null
  const done = m?.statuses.find(s => s.id === v?.statusId)?.name === '完了'

  const set = (p: Partial<IssueFields>) => setV(x => (x ? { ...x, ...p } : x))
  // 状態を処理中にしたら実績開始日、処理済み・完了にしたら実績終了日を、空なら今日にする（保存前に欄で見える）
  const setStatus = (id: number) => {
    const f = actualFor(m?.statuses.find(s => s.id === id)?.name ?? '')
    const fid = f === 'actualStart' ? m?.actualStartField : f === 'actualEnd' ? m?.actualEndField : null
    setV(x => (!x ? x : fid != null && !x.custom[fid] ? { ...x, statusId: id, custom: { ...x.custom, [fid]: toIso(today) } } : { ...x, statusId: id }))
  }
  const submit = async () => {
    if (!ready || !v || bad || busy) return
    if (!Object.keys(form).length) { onClose(); return }
    setBusy(true)
    setErr(null)
    const r = await saveIssue(issueKey, form, v, defs)
    setBusy(false)
    if (r.ok) { onSaved?.(issueKey); onClose() }
    else setErr(errorText(r.error))
  }
  const label = (k: string) => ({ summary: '件名', description: '詳細', statusId: '状態', resolutionId: '完了理由', assigneeId: '担当者', issueTypeId: '種別', priorityId: '優先度', 'categoryId[]': 'カテゴリー', 'milestoneId[]': 'マイルストーン', 'versionId[]': '発生バージョン', parentIssueId: '親課題', startDate: '開始日', dueDate: '期限日', estimatedHours: '予定時間', actualHours: '実績時間' } as Record<string, string>)[k]
    ?? defs.find(d => d.id === Number(/^customField_(\d+)/.exec(k)?.[1]))?.name ?? k

  return (
    <Dialog className="edit" label={`${issueKey} を編集`} onCancel={onClose} hold={busy ? 'busy' : Object.keys(form).length ? 'dirty' : null}>
      <form onSubmit={e => { e.preventDefault(); void submit() }}>
        <h3>課題を編集 <span style={{ color: 'var(--tx3)', fontWeight: 400 }}>{issueKey}</span>
          {onOpenBacklog && <a className="lnk" onClick={onOpenBacklog}>Backlogで開く<i className="ti ti-external-link" /></a>}
        </h3>
        {!loaded && <p className="s"><span className="spin-c sm" style={{ marginLeft: 0 }} /> Backlogから読み込んでいます…</p>}
        {loaded && 'error' in loaded && <div className="formerr" role="alert" style={{ margin: '8px 20px 14px' }}>課題を読み込めませんでした（{loaded.error}）</div>}
        {ready && v && m && (
          <fieldset className="plain" disabled={busy}>
            <div className="cols2">
              <div>
                <div className="row">
                  <label htmlFor="ei-sum">件名<span className="req">*</span></label>
                  <div className="inp"><input id="ei-sum" autoFocus value={v.summary} maxLength={255} onChange={e => set({ summary: e.target.value })} /></div>
                </div>
                <div className="row top">
                  <label htmlFor="ei-desc">詳細</label>
                  <textarea id="ei-desc" className="ta" rows={9} value={v.description} onChange={e => set({ description: e.target.value })} />
                </div>
                {defs.some(d => applies(d, v.issueTypeId)) && <div className="grp-h">このプロジェクトの項目</div>}
                {m.predField != null && defs.some(d => d.id === m.predField && applies(d, v.issueTypeId)) && (
                  <div className="row top">
                    <label htmlFor="ei-pred">先行課題</label>
                    <PredPicker id="ei-pred" self={issueKey} issues={sameProject}
                      value={parseKeys(typeof v.custom[m.predField] === 'string' ? v.custom[m.predField] : '', issueKey)}
                      onChange={keys => set({ custom: { ...v.custom, [m.predField!]: keys.join(', ') } })} />
                  </div>
                )}
                <CustomFields defs={defs} typeId={v.issueTypeId} values={v.custom} other={v.other} prefix="ei" skip={m.predField != null ? [m.predField] : []}
                  onChange={(id, x) => set({ custom: { ...v.custom, [id]: x } })} onOther={(id, x) => set({ other: { ...v.other, [id]: x } })} />
                <div className="row top">
                  <label htmlFor="ei-cmt">コメント</label>
                  <textarea id="ei-cmt" className="ta" rows={2} placeholder="変更と一緒に残すコメント（任意）" value={comment} onChange={e => setComment(e.target.value)} />
                </div>
              </div>
              <div>
                <div className="row">
                  <label htmlFor="ei-st">状態</label>
                  <select id="ei-st" className="dd" value={v.statusId} onChange={e => setStatus(Number(e.target.value))}>
                    {m.statuses.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </div>
                {(done || v.resolutionId != null) && (
                  <div className="row">
                    <label htmlFor="ei-res">完了理由</label>
                    <select id="ei-res" className="dd" value={v.resolutionId ?? ''} onChange={e => set({ resolutionId: e.target.value === '' ? null : Number(e.target.value) })}>
                      <option value="">なし</option>
                      {ready.choices.resolutions.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
                    </select>
                  </div>
                )}
                <div className="row">
                  <label htmlFor="ei-who">担当者</label>
                  <select id="ei-who" className="dd" value={v.assigneeId ?? ''} onChange={e => set({ assigneeId: e.target.value ? Number(e.target.value) : null })}>
                    <option value="">未割当</option>
                    {m.users.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
                  </select>
                </div>
                <div className="row">
                  <label htmlFor="ei-type">種別</label>
                  <div className="pair">
                    <select id="ei-type" className="dd" value={v.issueTypeId} onChange={e => set({ issueTypeId: Number(e.target.value) })}>
                      {m.types.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                    </select>
                    <label htmlFor="ei-prio" style={{ color: 'var(--tx2)' }}>優先度</label>
                    <select id="ei-prio" className="dd" style={{ flex: 'none', width: 64 }} value={v.priorityId} onChange={e => set({ priorityId: Number(e.target.value) })}>
                      {Object.entries(PRIORITY_ID).map(([n, id]) => <option key={id} value={id}>{n}</option>)}
                    </select>
                  </div>
                </div>
                <div className="row">
                  <label htmlFor="ei-cat">カテゴリー</label>
                  <MultiPick id="ei-cat" label="カテゴリー" items={ready.choices.categories} value={v.categoryIds.map(String)} onChange={x => set({ categoryIds: x.map(Number) })} />
                </div>
                <div className="row">
                  <label htmlFor="ei-ms">マイルストーン</label>
                  <select id="ei-ms" className="dd" value={v.milestoneId ?? ''} onChange={e => set({ milestoneId: e.target.value ? Number(e.target.value) : null })}>
                    <option value="">なし</option>
                    {v.milestoneId != null && !data.milestones.some(x => x.id === v.milestoneId) && <option value={v.milestoneId}>（アーカイブ済み）</option>}
                    {sortMs(data.milestones).map(x => <option key={x.id} value={x.id}>◆ {x.name}{x.due ? `（${md(x.due)}）` : ''}</option>)}
                  </select>
                </div>
                <div className="row">
                  <label htmlFor="ei-ver">発生バージョン</label>
                  <MultiPick id="ei-ver" label="発生バージョン" items={sortMs(data.milestones)} value={v.versionIds.map(String)} onChange={x => set({ versionIds: x.map(Number) })} />
                </div>
                <div className="row">
                  <label htmlFor="ei-par">親課題</label>
                  <select id="ei-par" className="dd" value={v.parentIssueId ?? ''} onChange={e => set({ parentIssueId: e.target.value ? Number(e.target.value) : null })}>
                    <option value="">なし</option>
                    {v.parentIssueId != null && !parents.some(p => m.idOf(p.key) === v.parentIssueId) && <option value={v.parentIssueId}>（今の親課題）</option>}
                    {parents.map(p => { const id = m.idOf(p.key); return id == null ? null : <option key={p.key} value={id}>{p.key} {p.summary}</option> })}
                  </select>
                </div>
                <div className="row">
                  <label htmlFor="ei-start">予定</label>
                  <div className="pair">
                    <input id="ei-start" type="date" className="dd" min="2000-01-01" max="2100-12-31" value={v.startDate} onChange={e => set({ startDate: e.target.value })} />
                    <span style={{ color: 'var(--tx3)' }}>〜</span>
                    <input type="date" className="dd" aria-label="期限日" min="2000-01-01" max="2100-12-31" value={v.dueDate} onChange={e => set({ dueDate: e.target.value })} />
                  </div>
                </div>
                <div className="row">
                  <label htmlFor="ei-eh">予定時間</label>
                  <div className="pair">
                    <div className="inp" style={{ flex: 'none', width: 80 }}><input id="ei-eh" inputMode="decimal" value={v.estimatedHours} onChange={e => set({ estimatedHours: e.target.value })} /><span style={{ marginLeft: 'auto', color: 'var(--tx3)' }}>h</span></div>
                    <label htmlFor="ei-ah" style={{ color: 'var(--tx2)' }}>実績</label>
                    <div className="inp" style={{ flex: 'none', width: 80 }}><input id="ei-ah" inputMode="decimal" value={v.actualHours} onChange={e => set({ actualHours: e.target.value })} /><span style={{ marginLeft: 'auto', color: 'var(--tx3)' }}>h</span></div>
                  </div>
                </div>
              </div>
            </div>
          </fieldset>
        )}
        <div className="ft">
          {/* 誤りは下に出す（欄が多く、上の欄の外に出ても見えるように） */}
          {err || bad ? <span className="chg bad" role="alert">{err ?? bad}</span>
            : <span className="chg">{changed.length ? `変えた項目：${changed.map(label).join('・')}${form.comment ? '（コメントも残します）' : ''}` : form.comment ? 'コメントだけを残します' : ready ? '変えた項目はありません' : ''}</span>}
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          <button type="submit" className="btn pri" disabled={!ready || !!bad || busy || !Object.keys(form).length}>
            {busy && <span className="spin-c sm" style={{ marginLeft: 0 }} />}
            {busy ? '保存しています…' : '保存'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

/** 先行課題：同じプロジェクトの課題から選ぶ（自分と、循環になる後続は出さない）。選んだものはチップで並べる */
function PredPicker({ id, self, issues, value, onChange }: { id: string; self: string; issues: Issue[]; value: string[]; onChange: (keys: string[]) => void }) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [hi, setHi] = useState(0)
  const byKey = useMemo(() => new Map(issues.map(i => [i.key, i])), [issues])
  const cands = useMemo(() => predCandidates(self, issues), [self, issues])
  const t = q.trim().toLowerCase()
  const list = cands.filter(i => !value.includes(i.key) && (!t || i.key.toLowerCase().includes(t) || i.summary.toLowerCase().includes(t))).slice(0, 30)
  const add = (k: string) => { onChange([...value, k]); setQ(''); setHi(0) }
  return (
    <div className="predpick">
      <div className="chips" onClick={e => (e.currentTarget.querySelector('input') as HTMLInputElement | null)?.focus()}>
        {value.map(k => (
          <span key={k} className="pchip" title={byKey.get(k)?.summary ?? '（このプロジェクトに無い課題）'}>
            <b>{k}</b>{byKey.get(k) && <span>{byKey.get(k)!.summary}</span>}
            <i className="ti ti-x" role="button" aria-label={`${k} を外す`} onClick={() => onChange(value.filter(x => x !== k))} />
          </span>
        ))}
        <input id={id} value={q} placeholder={value.length ? '' : 'キーか件名で探す'} autoComplete="off"
          onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 120)}
          onChange={e => { setQ(e.target.value); setHi(0); setOpen(true) }}
          onKeyDown={e => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setHi(h => Math.min(h + 1, list.length - 1)) }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setHi(h => Math.max(h - 1, 0)) }
            else if (e.key === 'Enter' && open && list[hi]) { e.preventDefault(); add(list[hi].key) }
            else if (e.key === 'Backspace' && !q && value.length) onChange(value.slice(0, -1))
            else if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false) }
          }} />
      </div>
      {open && (
        <div className="plist" role="listbox">
          {list.map((i, n) => (
            <div key={i.key} role="option" aria-selected={n === hi} className={n === hi ? 'hi' : ''} onMouseDown={e => { e.preventDefault(); add(i.key) }} onMouseEnter={() => setHi(n)}>
              <b>{i.key}</b><span>{i.summary}</span>
            </div>
          ))}
          {!list.length && <div className="none">{t ? '当てはまる課題はありません' : '選べる課題はありません'}</div>}
          {cands.length < issues.length - 1 && <div className="note">この課題の後続（循環になる課題）は出していません</div>}
        </div>
      )}
    </div>
  )
}
