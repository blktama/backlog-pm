// 出力（モック export-menu / export-excel / export-done）
import { useEffect, useRef, type ReactNode } from 'react'
import { Menu } from './Menu.tsx'
import { fmtYMD, type Day } from '../lib/date.ts'
import { EXTRA_COLS, type ExtraCol } from '../lib/report.ts'

/** 出力メニュー。出力ボタンの右端にそろえて下に出す。onPdf・onPng・onExcel がなければその項目は出さない */
export function ExportMenu({ anchor, onClose, onHtml, onPdf, onPng, onExcel, excelNote, extra }: {
  anchor: HTMLElement; onClose: () => void; onHtml: () => void
  onPdf?: () => void; onPng?: () => void; onExcel?: () => void
  /** Excelの説明（既定は報告用の形式） */
  excelNote?: string
  /** メニューの下部に足すオプション（顧客共有用チェックなど） */
  extra?: ReactNode
}) {
  const r = anchor.getBoundingClientRect()
  const pick = (f: () => void) => () => {
    onClose()
    f()
  }
  const item = (icon: string, label: string, note: string, f: () => void) => (
    <button type="button" className="o" role="menuitem" onClick={pick(f)}>
      <i className={`ti ti-${icon}`} />
      <div><b>{label}</b><small>{note}</small></div>
    </button>
  )
  return (
    <Menu className="pop outm" x={r.right - 330} y={r.bottom + 6} anchor={anchor} onClose={onClose}>
      {onPdf && item('file-type-pdf', 'PDF', '報告資料に。A3横の1枚に収めます', onPdf)}
      {onPng && item('photo', '画像（PNG）', 'スライドやチャットに貼る用', onPng)}
      {item('file-type-html', 'HTML', '今の表示のまま1ファイルに。ブラウザで見られます', onHtml)}
      {onExcel && item('file-spreadsheet', onPdf ? 'Excel' : 'Excel…', excelNote ?? '報告用の形式（日付のガント付き）', onExcel)}
      {extra}
    </Menu>
  )
}

/** Excelに出力：足す列を選ぶ */
export function ExcelDialog({ count, range, extras, onToggle, onCancel, onOk }: {
  count: number
  range: { start: Day; end: Day } | null
  extras: ExtraCol[]
  onToggle: (c: ExtraCol) => void
  onCancel: () => void
  onOk: () => void
}) {
  const ok = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    ok.current?.focus()
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onCancel() }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [onCancel])
  return (
    <div className="scrim" onPointerDown={e => { if (e.target === e.currentTarget) onCancel() }}>
      <div className="dlg xl" role="dialog" aria-modal="true" aria-labelledby="xl-h">
        <h3 id="xl-h">Excelに出力</h3>
        <p className="s">報告用の形式で出力します。キー・親子・親課題キー・種別・件名・カテゴリー・状態と、日付のガントです。</p>
        <div className="row"><label>対象</label><span>今の表示条件の課題 <b>{count}件</b>（開始日順）</span></div>
        <div className="row">
          <label>期間</label>
          <span>{range ? `${fmtYMD(range.start)} 〜 ${fmtYMD(range.end)}` : '—'}<span style={{ color: 'var(--tx3)' }}>　（課題の予定に合わせます）</span></span>
        </div>
        <div className="row atop">
          <label>足す列</label>
          <div className="cks">
            {EXTRA_COLS.map(c => (
              <label key={c.id} className="cb" style={{ width: 'auto', color: 'var(--tx)' }}>
                <input type="checkbox" checked={extras.includes(c.id)} onChange={() => onToggle(c.id)} />
                <span className={`ck ${extras.includes(c.id) ? 'on' : ''}`} />
                {c.label}
              </label>
            ))}
          </div>
        </div>
        <p className="hint">足した列は「状態」の右に入ります。選んだ列は次回も使います。</p>
        <div className="ft">
          <button type="button" className="btn" onClick={onCancel}>キャンセル</button>
          <button type="button" className="btn pri" ref={ok} disabled={!count} onClick={onOk}>保存先を選んで出力</button>
        </div>
      </div>
    </div>
  )
}

/** 保存したファイル名（パスの最後） */
export const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path
