// ガント下部の凡例（モックと同じ内容）
/** dates：開始・終了の列を出しているとき（同じ2段の約束なので凡例の文言に含める） */
export function Legend({ forecast, dates }: { forecast: boolean; dates?: boolean }) {
  return (
    <div className="legend">
      <span>
        {['open', 'run', 'fixed', 'closed'].map(c => <i key={c} className="lg" style={{ background: `color-mix(in srgb, var(--st-${c}) 55%, var(--panel))`, marginRight: 1 }} />)}
        予定（状態の色）
      </span>
      <span><i className="lg" style={{ background: 'var(--act)' }} />実績</span>
      <span><i className="lg" style={{ background: 'repeating-linear-gradient(-45deg,var(--act) 0 4px,var(--act2) 4px 7px)' }} />実績（進行中）</span>
      <span><i className="lg" style={{ background: 'var(--late)' }} />予定超過</span>
      {forecast && <span><i className="lg fcl" />見込み</span>}
      <span><span style={{ color: 'var(--ms)' }}>◆</span>マイルストーン</span>
      <span>→ 先行・後続</span>
      <span>{dates ? '工数・開始・終了' : '工数'}は 上段＝予定／下段＝実績</span>
      <span><i className="lg" style={{ background: 'var(--wk)' }} />土日</span>
      <span><i className="lg" style={{ background: 'var(--hol)' }} />祝日</span>
      <div className="sp" />
      <span style={{ color: 'var(--tx3)' }}>差異は営業日</span>
    </div>
  )
}
