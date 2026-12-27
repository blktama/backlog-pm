// 課題の詳細とコメントを読むポップオーバー（右クリック・行のアイコン・Spaceキーで開く。読むだけ）。
// コメントは「コメント」タブを開いたときに1回だけBacklogに問い合わせる
import { useEffect, useRef, useState } from 'react'
import { fetchComments, type IssueComment } from '../store/data.ts'
import { errorText } from '../lib/backlog.ts'
import { splitLinks } from '../lib/linkify.ts'
import { Menu } from './Menu.tsx'
import type { Issue } from '../lib/types.ts'

/** 幅（開く位置を決める側でも使う） */
export const PEEK_WIDTH = 420

const TABS = [['detail', '詳細'], ['comments', 'コメント']] as const
type Tab = (typeof TABS)[number][0]

const when = (iso: string) => {
  const d = new Date(iso)
  if (isNaN(+d)) return ''
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear() === new Date().getFullYear() ? '' : `${d.getFullYear()}/`}${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/** 詳細の本文。改行はそのまま、URLだけリンクにする（外部リンクは既定のブラウザで開く） */
function Description({ text }: { text: string }) {
  return (
    <div className="desc">
      {splitLinks(text).map((p, i) => (p.type === 'link'
        ? <a key={i} href={p.value} target="_blank" rel="noreferrer noopener">{p.value}</a>
        : p.value))}
    </div>
  )
}

interface PeekProps {
  x: number; y: number
  /** y をポップオーバーの下端にする（画面の下のほうの行は上へ開く） */
  above?: boolean
  issue: Issue
  /** 編集画面を開く（変えられないときは渡さない） */
  onEdit?: () => void
  onOpen?: () => void
  onClose: () => void
}

export function IssuePeek(p: PeekProps) {
  // 課題が変わったら中身を作り直す（タブ・コメントを持ち越さない）
  return <PeekBody key={p.issue.key} {...p} />
}

function PeekBody({ x, y, above, issue, onEdit, onOpen, onClose }: PeekProps) {
  const [tab, setTab] = useState<Tab>('detail')
  // コメントの状態はここで持つ（読み込めて高さが変わったときに、位置を直せるように）
  const [st, setSt] = useState<{ list: IssueComment[] } | { error: string } | null>(null)
  // 問い合わせの番号。閉じたあと・別の課題に変わったあとに届いた返事は捨てる
  const reqId = useRef(0)
  useEffect(() => () => { reqId.current++ }, [])
  const load = () => {
    const id = ++reqId.current
    setSt(null)
    void fetchComments(issue.key).then(r => {
      if (id === reqId.current) setSt(r.ok ? { list: r.list } : { error: errorText(r.error) })
    })
  }
  const asked = useRef(false)
  const select = (t: Tab) => {
    setTab(t)
    if (t === 'comments' && !asked.current) {
      asked.current = true
      load()
    }
  }
  // 開いたら本文に移る（↑↓でそのまま読み進められる。Spaceで閉じられる）
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => panel.current?.focus({ preventScroll: true }), [])
  const onTabKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    const next = TABS[tab === 'detail' ? 1 : 0][0]
    select(next)
    e.currentTarget.querySelector<HTMLElement>(`[data-tab="${next}"]`)?.focus()
  }
  const body = (issue.description ?? '').replace(/^\s*\n/, '').trimEnd()
  return (
    <Menu x={x} y={y} above={above} width={PEEK_WIDTH} onClose={onClose} className="pop peek" role="dialog" label={`${issue.key} の詳細・コメント`}>
      <div className="pkh">
        <span className="ttl" title={`${issue.key} ${issue.summary}`}><span className="key">{issue.key}</span>{issue.summary}</span>
        {onEdit && <button type="button" className="linklike" onClick={() => { onClose(); onEdit() }}>編集…</button>}
        {onOpen && <button type="button" className="linklike" onClick={onOpen}>Backlogで開く<i className="ti ti-external-link" /></button>}
      </div>
      <div className="pktabs" role="tablist" aria-label="表示する内容" onKeyDown={onTabKey}>
        {TABS.map(([id, label]) => (
          <button key={id} type="button" role="tab" id={`peek-tab-${id}`} data-tab={id} aria-selected={tab === id} aria-controls="peek-panel" tabIndex={tab === id ? 0 : -1} onClick={() => select(id)}>{label}</button>
        ))}
      </div>
      <div ref={panel} className="scroll" id="peek-panel" role="tabpanel" aria-labelledby={`peek-tab-${tab}`} tabIndex={0}>
        {tab === 'detail' ? (
          body.trim() ? <Description text={body} /> : <div className="empty">詳細はありません</div>
        ) : (
          <>
            {!st && <div className="empty"><span className="spin-c sm" style={{ marginLeft: 0 }} /> 読み込んでいます…</div>}
            {st && 'error' in st && <div className="empty">読み込めませんでした（{st.error}）<button type="button" className="linklike" onClick={load}>再試行</button></div>}
            {st && 'list' in st && !st.list.length && <div className="empty">コメントはありません</div>}
            {st && 'list' in st && st.list.map(c => (
              <div key={c.id} className="cm">
                <div className="cmw"><b>{c.author}</b><small>{when(c.created)}</small></div>
                <p>{c.content}</p>
              </div>
            ))}
          </>
        )}
      </div>
      {tab === 'comments' && st && 'list' in st && st.list.length > 0 && <div className="cmf">新しい順に5件まで</div>}
    </Menu>
  )
}
