// AI相談：ガントの右のチャット欄。表示中のプロジェクトと選んでいる課題を対象に、吹き出しで話す。
// 変更はAIの提案（差分）を利用者が承認したときだけ、反映の直前にBacklogの最新の値を確かめてから書く
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useAi, useAiPrefs, refreshAiStatus } from '../store/ai.ts'
import { nid, send, type Env, type Msg, type Thread } from '../lib/ai/session.ts'
import { FIELD_LABEL, validatePredecessorChanges, type Proposal, type ProposalRow, type World } from '../lib/ai/tools.ts'
import { demoEngine } from '../lib/ai/demo.ts'
import { DEMO } from '../store/mode.ts'
import type { AiStatus } from '../../../shared/ai.ts'

const bridge = typeof window !== 'undefined' ? window.bpm?.ai : undefined

/** ChatGPTにつないで使う（Electronの本体）。デモはAIの代わりの決まった応答 */
const realEngine: Env['engine'] = {
  respond: (req, onDelta) => new Promise(resolve => {
    const off = bridge!.onDelta((id, s) => { if (id === req.id) onDelta(s) })
    bridge!.respond(req).then(r => { off(); resolve(r) }, e => { off(); resolve({ ok: false, error: { code: 'ipc', message: String(e) } }) })
  }),
  cancel: id => { bridge?.cancel(id) }
}

/** 対象の表示名（画面をまたぐ相談の「@…」は、人が読める名前にする） */
const TARGET_LABEL: Record<string, string> = { '@members': '全プロジェクト（メンバー）', '@planAll': '全プロジェクト（大線表）' }

/** 行を反映すると、開始日が期限日より後になる課題（一部の行だけを選んだときや、片方の日付が変わっていたとき） */
export function dateInversions(rows: ProposalRow[], datesOf: (key: string) => { start: string | null; due: string | null } | undefined): string[] {
  return [...new Set(rows.filter(r => r.field === 'start' || r.field === 'due').map(r => r.key))].flatMap(key => {
    const cur = datesOf(key)
    const s = rows.find(r => r.key === key && r.field === 'start'), d = rows.find(r => r.key === key && r.field === 'due')
    const start = s ? s.after : cur?.start ?? null, due = d ? d.after : cur?.due ?? null
    return start && due && due < start ? [`${key} は開始日（${start}）が期限日（${due}）より後になります`] : []
  })
}

export interface AiPanelProps {
  projectKey: string
  /** 道具が見るもの（呼ばれたときの今の値） */
  world: () => World
  selected: string[]
  /** 課題キーのリンク：その課題を選んでガントで見せる */
  onIssue: (key: string) => void
  /** 提案を反映する（直前の読み直し・書き込み・結果）。結果の文 */
  apply: (p: Proposal) => Promise<string>
  onClose: () => void
}

export function AiPanel(p: AiPanelProps) {
  const prefs = useAiPrefs()
  const status = useAi(s => s.status)
  const stored = useAi(s => s.threads[p.projectKey])
  const empty = useMemo(() => useAi.getState().thread(p.projectKey), [p.projectKey])
  const thread = stored ?? empty
  const [signing, setSigning] = useState(false)
  const [signErr, setSignErr] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  const [text, setText] = useState('')
  const listRef = useRef<HTMLDivElement>(null)
  const latest = useRef(p)
  latest.current = p

  useEffect(() => { if (!DEMO) refreshAiStatus() }, [])
  // 新しい吹き出しが出たら下へ
  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [thread.msgs])

  const ready = DEMO || (status?.signedIn && status.plan === 'ok')
  const env = useMemo((): Env => ({
    engine: DEMO ? demoEngine : realEngine,
    world: () => latest.current.world(),
    selected: () => latest.current.selected,
    apply: pr => latest.current.apply(pr),
    get: () => useAi.getState().thread(p.projectKey),
    update: (t: Thread) => useAi.getState().put(t)
  }), [p.projectKey])

  const submit = () => {
    const s = text.trim()
    if (!s || thread.busy || !ready) return
    setText('')
    send(env, s).catch(e => {
      const t = useAi.getState().thread(p.projectKey)
      useAi.getState().put({ ...t, busy: false, msgs: [...t.msgs, { id: nid(), role: 'error', text: `うまくいきませんでした（${e instanceof Error ? e.message : e}）` }] })
    })
  }
  const stop = () => {
    const t = useAi.getState().thread(p.projectKey)
    useAi.getState().put({ ...t, stopped: true })
    if (t.reqId) env.engine.cancel(t.reqId)
  }

  // 画面のボタンで提案を反映・取り下げたとき（AIにも次の話しかけで伝わるよう会話に残す）
  const decide = async (shown: Proposal, ok: boolean) => {
    const put = (fn: (t: Thread) => Thread) => useAi.getState().put(fn(useAi.getState().thread(p.projectKey)))
    // 押した時点の提案（置き換え・反映済みになっていれば何もしない）
    const pr = useAi.getState().thread(p.projectKey).proposals[shown.id]
    if (!pr || pr.state !== 'open') return
    if (!ok) {
      put(t => ({ ...t, proposals: { ...t.proposals, [pr.id]: { ...pr, state: 'dismissed', note: 'やめました' } }, items: [...t.items, { role: 'developer', content: `利用者は画面で提案 ${pr.id} をやめました（反映していません）` }] }))
      return
    }
    // 反映するのは、画面でチェックが付いた行だけ（中身はストアの最新の提案から取る）
    const rowId = (r: ProposalRow) => `${r.key}:${r.field}`
    const picked = new Set(shown.rows.map(rowId))
    const target: Proposal = { ...pr, rows: pr.rows.filter(r => picked.has(rowId(r))) }
    if (!target.rows.length) return
    const skipped = pr.rows.filter(r => !picked.has(rowId(r)))
    if (skipped.length) {
      const w = p.world()
      const all = [...w.issues, ...w.cross]
      const bad = dateInversions(target.rows, k => all.find(i => i.key === k))
      if (bad.length) {
        put(t => ({ ...t, msgs: [...t.msgs, { id: nid(), role: 'error', text: `反映していません。${bad.join('／')}。開始日と期限日の両方を選んでください` }] }))
        return
      }
      const cyc = validatePredecessorChanges(all, target.rows)
      if (cyc) {
        put(t => ({ ...t, msgs: [...t.msgs, { id: nid(), role: 'error', text: `反映していません。${cyc}` }] }))
        return
      }
    }
    put(t => ({ ...t, busy: true }))
    try {
      let r: string
      try {
        r = await p.apply(target)
      } catch (e) {
        r = `反映できませんでした（${e instanceof Error ? e.message : e}）`
      }
      // 結果が出たカードには、実際に反映した行と、見送った件数を残す
      put(t => {
        const done = t.proposals[pr.id]
        if (!skipped.length || !done || done.state === 'open') return t
        const note = [done.note, `${skipped.length}件は見送りました`].filter(Boolean).join('／')
        return { ...t, proposals: { ...t.proposals, [pr.id]: { ...done, rows: target.rows, note } } }
      })
      const left = skipped.length ? `（利用者が見送った行：${skipped.map(s => `${s.key} の${FIELD_LABEL[s.field]}`).join('、')}）` : ''
      put(t => ({ ...t, msgs: [...t.msgs, { id: nid(), role: 'note', text: r }], items: [...t.items, { role: 'developer', content: `利用者は画面のボタンで提案 ${pr.id} の反映を選びました${left}。結果：${r}` }] }))
    } finally {
      put(t => ({ ...t, busy: false }))
    }
  }

  const signIn = async (consent = false) => {
    if (!bridge) return
    setSigning(true)
    setSignErr(null)
    const r = await bridge.signIn(consent)
    setSigning(false)
    if (!r.ok) setSignErr(r.message)
    await refreshAiStatus()
  }
  const recheck = async () => {
    if (!bridge) return
    setChecking(true)
    useAi.getState().setStatus(await bridge.check())
    setChecking(false)
  }

  // 幅の変更（左端をドラッグ）
  const onGrip = (e: React.PointerEvent) => {
    e.preventDefault()
    const x0 = e.clientX, w0 = prefs.width
    const move = (ev: PointerEvent) => prefs.setWidth(w0 + (x0 - ev.clientX))
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up) }
    addEventListener('pointermove', move)
    addEventListener('pointerup', up)
    addEventListener('pointercancel', up)
  }

  const w = p.world()
  const sel = p.selected.filter(k => w.issues.some(i => i.key === k))

  return (
    <aside className="aipanel" style={{ width: prefs.width }} aria-label="AIに相談">
      <div className="aigrip" onPointerDown={onGrip} onDoubleClick={() => prefs.setWidth(380)} title="ドラッグで幅を変える（ダブルクリックで元に戻す）" />
      <div className="aih">
        <b><i className="ti ti-message-chatbot" /> AIに相談</b>
        <span className="sp" />
        <button className="ib" title="新しい相談（この会話を消す）" disabled={thread.busy || !thread.msgs.length} onClick={() => useAi.getState().reset(p.projectKey)}><i className="ti ti-message-plus" /></button>
        <button className="ib" title="たたむ（⌘J／Ctrl+J）" onClick={p.onClose}><i className="ti ti-layout-sidebar-right-collapse" /></button>
      </div>
      <div className="aitarget" title="話しかけると、この対象について相談します（選んでいる課題を変えると対象も変わります）">
        <span className="lb">対象</span>
        <span className="chip pj">{w.person ?? TARGET_LABEL[w.projectKey] ?? w.projectKey}</span>
        {sel.slice(0, 4).map(k => <button key={k} className="chip" onClick={() => p.onIssue(k)}>{k}</button>)}
        {sel.length > 4 && <span className="chip more">ほか{sel.length - 4}件</span>}
        {!sel.length && <span className="none">課題を選ぶと「この課題」で話せます</span>}
      </div>

      {!DEMO && !status?.available && status && (
        <div className="aibox">このPCでは、ChatGPTの接続を安全に保存できないため使えません。ほかの機能は今までどおり使えます。</div>
      )}
      {!DEMO && status?.available && !status.signedIn && (
        <div className="aibox">
          <b>ChatGPTプランを使う</b>
          <p>このアプリでのAIへの相談に、ChatGPTプランに含まれる利用枠を使います。Backlogの課題・集計のうち、相談に要る分だけをAIに送ります（APIキー・課題の詳細説明・コメントは送りません）。</p>
          {signing ? (
            <p className="muted"><span className="spin-c sm" style={{ marginLeft: 0 }} /> ブラウザでサインインしてください… <a onClick={() => bridge?.cancelSignIn()}>やめる</a></p>
          ) : (
            <button className="btn chatgpt" onClick={() => signIn()}><i className="ti ti-brand-openai" /> ChatGPTで続ける</button>
          )}
          {signErr && <p className="err">{signErr}</p>}
        </div>
      )}
      {!DEMO && status?.signedIn && status.plan !== 'ok' && (
        <PlanBox status={status} checking={checking} onCheck={recheck} onConsent={() => signIn(true)} />
      )}
      {!DEMO && status?.signedIn && status.plan === 'ok' && !status.welcomed && (
        <div className="aibox">
          <b>ChatGPTプランを使用中です</b>
          <p>このアプリでの相談は、ChatGPTプランの利用枠から差し引かれます。利用状況はChatGPTの設定で管理できます。</p>
          <button className="btn" onClick={async () => { await bridge?.welcomed(); refreshAiStatus() }}>わかりました</button>
        </div>
      )}

      <div className="ailist" ref={listRef}>
        {!thread.msgs.length && ready && (
          <div className="aiempty">
            <p>ガントを見ながら、ふだんの言葉で話しかけてください。</p>
            <p className="muted">たとえば「来月、誰に負荷が集中してる？」「このタスクをもう少し余裕のある人に振り直して」「このタスクを来月以降にスライドして」</p>
            <p className="muted">変更は、差分を見て承認したものだけBacklogに反映します。</p>
          </div>
        )}
        {thread.msgs.map(m => <Bubble key={m.id} m={m} thread={thread} world={w} onIssue={p.onIssue} onDecide={decide} />)}
      </div>

      <div className="aiin">
        <textarea
          value={text}
          placeholder={ready ? '話しかける（Enterで送る・Shift+Enterで改行）' : DEMO ? '' : 'ChatGPTにつなぐと話しかけられます'}
          disabled={!ready}
          rows={2}
          onChange={e => setText(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit() } }}
        />
        {thread.busy && thread.reqId ? (
          <button className="btn" title="止める" onClick={stop}><i className="ti ti-player-stop" /></button>
        ) : (
          <button className="btn pri" title="送る" disabled={!ready || !text.trim() || thread.busy} onClick={submit}><i className="ti ti-send" /></button>
        )}
      </div>
      <div className="aifoot">
        {DEMO ? <span>デモ：ChatGPTにはつながず、決まった応答を返します</span> : status?.signedIn && status.plan === 'ok' ? (
          <><span><i className="ti ti-brand-openai" /> ChatGPTプランを使用中</span><a onClick={() => bridge?.openUsage()}>利用状況を管理</a></>
        ) : <span>AIにつながっていなくても、ほかの機能は今までどおり使えます</span>}
      </div>
    </aside>
  )
}

function PlanBox({ status, checking, onCheck, onConsent }: { status: AiStatus; checking: boolean; onCheck: () => void; onConsent: () => void }) {
  const title = { unchecked: 'ChatGPTプランで使えるか、まだ確かめていません', no_scope: 'ChatGPTプランの利用が許可されていません', not_eligible: 'このアカウントでは、ChatGPTプランでAIを使えません', limit: '利用の上限に達しました', unavailable: '一時的に使えません', error: 'AIを使えませんでした', ok: '' }[status.plan]
  return (
    <div className="aibox warn">
      <b>{title}</b>
      {status.planMessage && <p>{status.planMessage}</p>}
      <p className="muted">サインイン中：{status.email ?? status.name ?? '（不明）'}</p>
      <div className="row">
        {status.plan === 'no_scope' ? <button className="btn" onClick={onConsent}>許可し直す</button> : <button className="btn" disabled={checking} onClick={onCheck}>{checking ? '確かめています…' : 'もう一度確かめる'}</button>}
        {status.plan === 'limit' ? <button className="btn pri" onClick={() => bridge?.openUsage()}>利用状況を管理</button> : <a onClick={() => bridge?.openUsage()}>利用状況を管理</a>}
      </div>
    </div>
  )
}

function Bubble({ m, thread, world, onIssue, onDecide }: { m: Msg; thread: Thread; world: World; onIssue: (k: string) => void; onDecide: (p: Proposal, ok: boolean) => void }) {
  if (m.role === 'proposal') {
    const pr = m.proposalId ? thread.proposals[m.proposalId] : undefined
    return pr ? <ProposalCard p={pr} busy={thread.busy} world={world} onIssue={onIssue} onDecide={onDecide} /> : null
  }
  if (m.role === 'user') {
    return (
      <div className="ab me">
        <div className="bb">{m.text}</div>
        {m.target && <div className="tg">{m.target.join(' · ')}</div>}
      </div>
    )
  }
  if (m.role === 'error') return <div className="ab err"><div className="bb"><i className="ti ti-alert-triangle" /> {m.text}</div></div>
  if (m.role === 'note') return <div className="ab note"><div className="bb">{m.text}</div></div>
  return (
    <div className="ab ai">
      <div className="bb">{m.text ? <Md text={m.text} world={world} onIssue={onIssue} /> : m.streaming ? <span className="dots"><i /><i /><i /></span> : null}</div>
    </div>
  )
}

function ProposalCard({ p, busy, world, onIssue, onDecide }: { p: Proposal; busy: boolean; world: World; onIssue: (k: string) => void; onDecide: (p: Proposal, ok: boolean) => void }) {
  const st = { open: null, applied: '反映しました', stale: '古くなった案', dismissed: 'やめました', failed: '反映できませんでした' }[p.state]
  const canPick = p.state === 'open' && p.rows.length > 1
  const [checked, setChecked] = useState<boolean[]>(() => p.rows.map(() => true))
  const selectedRows = canPick ? p.rows.filter((_, i) => checked[i] !== false) : p.rows
  const toggleRow = (i: number) => setChecked(c => c.map((v, j) => (j === i ? !v : v)))
  return (
    <div className={`aprop ${p.state}`}>
      <div className="aph">
        <span className="pid">{p.id}</span>
        <b>{p.title || '変更の提案'}</b>
        {st && <span className="st">{st}</span>}
      </div>
      <table>
        <thead><tr>{canPick && <th style={{ width: 22 }} />}<th>課題</th><th>項目</th><th>変更前</th><th /><th>変更後</th></tr></thead>
        <tbody>
          {p.rows.map((r, n) => (
            <tr key={n} style={canPick && !checked[n] ? { opacity: 0.45 } : undefined}>
              {canPick && (
                <td><input type="checkbox" aria-label={`${r.key} の${FIELD_LABEL[r.field]}を反映対象にする`} checked={checked[n] !== false} disabled={busy} onChange={() => toggleRow(n)} /></td>
              )}
              <td>
                <KeyLink k={r.key} world={world} onIssue={onIssue} />
                {r.summary && <div style={{ fontSize: 11, color: 'var(--tx3)', maxWidth: 140, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.summary}>{r.summary}</div>}
              </td>
              <td>{FIELD_LABEL[r.field]}</td>
              <td className="bf">{r.before ?? '—'}</td>
              <td className="ar">→</td>
              <td className="af">{r.after ?? '（空）'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {p.warnings.length > 0 && (
        <ul className="apw">{p.warnings.map((s, n) => <li key={n}><Md text={s} world={world} onIssue={onIssue} inline /></li>)}</ul>
      )}
      {p.note && p.state !== 'open' && <p className="apn">{p.note}</p>}
      {p.state === 'open' && (
        <div className="apb">
          <span className="muted">この差分だけを反映します（直前にBacklogの値を確かめます）</span>
          <button className="btn" disabled={busy} onClick={() => onDecide(p, false)}>やめる</button>
          <button className="btn pri" disabled={busy || !selectedRows.length} onClick={() => onDecide(canPick ? { ...p, rows: selectedRows } : p, true)}>
            {canPick && selectedRows.length < p.rows.length ? `選んだ${selectedRows.length}件を反映` : 'この変更を反映'}
          </button>
        </div>
      )}
    </div>
  )
}

const KEY_RE = /\b[A-Z][A-Z0-9_]*-\d+\b/g

function KeyLink({ k, world, onIssue }: { k: string; world: World; onIssue: (k: string) => void }) {
  const known = world.issues.some(i => i.key === k) || world.cross.some(i => i.key === k)
  if (!known) return <>{k}</>
  const mine = world.issues.some(i => i.key === k)
  const is = world.issues.find(i => i.key === k) ?? world.cross.find(i => i.key === k)
  return <button className="klink" title={`${is?.summary ?? ''}${mine ? '（ガントで見る）' : '（ほかのプロジェクトの課題）'}`} onClick={() => mine && onIssue(k)}>{k}</button>
}

/** 文の中の **太字**・`コード`・課題キー（リンク） */
function inline(s: string, world: World, onIssue: (k: string) => void): ReactNode[] {
  const out: ReactNode[] = []
  const parts = s.split(/(\*\*[^*]+\*\*|`[^`]+`)/)
  parts.forEach((part, n) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) { out.push(<b key={n}>{inline(part.slice(2, -2), world, onIssue)}</b>); return }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) { out.push(<code key={n}>{part.slice(1, -1)}</code>); return }
    let last = 0
    for (const mt of part.matchAll(KEY_RE)) {
      if (mt.index! > last) out.push(part.slice(last, mt.index))
      out.push(<KeyLink key={`${n}-${mt.index}`} k={mt[0]} world={world} onIssue={onIssue} />)
      last = mt.index! + mt[0].length
    }
    if (last < part.length) out.push(part.slice(last))
  })
  return out
}

/** AIの応答の表示：段落・箇条書き・見出し・表だけの小さなMarkdown（HTMLとしては解釈しない） */
function Md({ text, world, onIssue, inline: one }: { text: string; world: World; onIssue: (k: string) => void; inline?: boolean }) {
  if (one) return <>{inline(text, world, onIssue)}</>
  const lines = text.split('\n')
  const blocks: ReactNode[] = []
  for (let i = 0; i < lines.length; ) {
    const l = lines[i]
    if (/^\s*\|/.test(l)) {
      const rows: string[][] = []
      while (i < lines.length && /^\s*\|/.test(lines[i])) {
        const cells = lines[i].trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim())
        if (!cells.every(c => /^:?-{2,}:?$/.test(c))) rows.push(cells)
        i++
      }
      const [head, ...body] = rows
      blocks.push(
        <div key={i} className="mdt"><table>
          {head && <thead><tr>{head.map((c, n) => <th key={n}>{inline(c, world, onIssue)}</th>)}</tr></thead>}
          <tbody>{body.map((r, n) => <tr key={n}>{r.map((c, k) => <td key={k}>{inline(c, world, onIssue)}</td>)}</tr>)}</tbody>
        </table></div>
      )
      continue
    }
    if (/^\s*[-*・]\s+/.test(l)) {
      const items: string[] = []
      while (i < lines.length && /^\s*[-*・]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*[-*・]\s+/, ''))
      blocks.push(<ul key={i}>{items.map((s, n) => <li key={n}>{inline(s, world, onIssue)}</li>)}</ul>)
      continue
    }
    if (/^\s*\d+[.)]\s+/.test(l)) {
      const items: string[] = []
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*\d+[.)]\s+/, ''))
      blocks.push(<ol key={i}>{items.map((s, n) => <li key={n}>{inline(s, world, onIssue)}</li>)}</ol>)
      continue
    }
    if (/^#{1,4}\s+/.test(l)) { blocks.push(<p key={i} className="mdh">{inline(l.replace(/^#{1,4}\s+/, ''), world, onIssue)}</p>); i++; continue }
    if (!l.trim()) { i++; continue }
    const para: string[] = []
    while (i < lines.length && lines[i].trim() && !/^\s*(\||[-*・]\s|\d+[.)]\s|#{1,4}\s)/.test(lines[i])) para.push(lines[i++])
    blocks.push(<p key={i}>{para.map((s, n) => <Fragment key={n}>{n > 0 && <br />}{inline(s, world, onIssue)}</Fragment>)}</p>)
  }
  return <>{blocks}</>
}
