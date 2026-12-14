// 課題の最近のコメント（右クリック→「最近のコメント…」で開く。開いたときに1回だけBacklogに問い合わせる）
import { useEffect, useState } from 'react'
import { fetchComments, type IssueComment } from '../store/data.ts'
import { errorText } from '../lib/backlog.ts'
import { Menu } from './Menu.tsx'
import type { Issue } from '../lib/types.ts'

const when = (iso: string) => {
  const d = new Date(iso)
  if (isNaN(+d)) return ''
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear() === new Date().getFullYear() ? '' : `${d.getFullYear()}/`}${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`
}

export function CommentsPop({ x, y, issue, onOpen, onClose }: { x: number; y: number; issue: Issue; onOpen?: () => void; onClose: () => void }) {
  const [st, setSt] = useState<{ list: IssueComment[] } | { error: string } | null>(null)
  const load = () => {
    setSt(null)
    void fetchComments(issue.key).then(r => setSt(r.ok ? { list: r.list } : { error: errorText(r.error) }))
  }
  useEffect(load, [issue.key])
  return (
    <Menu x={x} y={y} width={340} onClose={onClose} className="pop cmts">
      <div className="t cmh">
        <span>{issue.key} の最近のコメント</span>
        {onOpen && <a className="lnk" onClick={onOpen}>Backlogで開く<i className="ti ti-external-link" /></a>}
      </div>
      <div className="scroll">
        {!st && <div className="empty"><span className="spin-c sm" style={{ marginLeft: 0 }} /> 読み込んでいます…</div>}
        {st && 'error' in st && <div className="empty">読み込めませんでした（{st.error}）<button type="button" className="linklike" onClick={load}>再試行</button></div>}
        {st && 'list' in st && !st.list.length && <div className="empty">コメントはありません</div>}
        {st && 'list' in st && st.list.map(c => (
          <div key={c.id} className="cm">
            <div className="cmw"><b>{c.author}</b><small>{when(c.created)}</small></div>
            <p>{c.content}</p>
          </div>
        ))}
      </div>
      {st && 'list' in st && st.list.length > 0 && <div className="cmf">新しい順に5件まで</div>}
    </Menu>
  )
}
