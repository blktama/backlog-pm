// まとめ方のメニュー（ガントのツールバー）。フラット（まとめない）か、1段目・2段目・3段目を選ぶ。
// 押しても閉じない（続けて2段目・3段目を選べるように）
import { Menu, MenuItem } from './Menu.tsx'
import type { GroupOption } from '../lib/grouping.ts'

/** ボタンの文字（なし＝マイルストーン） */
export const groupLabel = (keys: string[], options: GroupOption[]) => {
  const ls = keys.flatMap(k => options.find(o => o.key === k)?.label ?? [])
  return ls.length ? ls.join(' › ') : 'マイルストーン'
}

export function GroupMenu({ anchor, value, options, flat, onFlat, onChange, onClose }: {
  anchor: HTMLElement; value: string[]; options: GroupOption[]
  /** フラット表示（なし＝フラットを選べない：大線表） */
  flat?: boolean; onFlat?: (flat: boolean) => void
  onChange: (v: string[]) => void; onClose: () => void
}) {
  const r = anchor.getBoundingClientRect()
  const first = value[0] ?? 'ms', second = value[1] ?? null, third = value[2] ?? null
  const set = (v: string[]) => { onFlat?.(false); onChange(v) }
  return (
    <Menu x={Math.max(8, r.right - 240)} y={r.bottom + 4} width={240} anchor={anchor} onClose={onClose}>
      <div className="t">1段目</div>
      {options.map(o => (
        <MenuItem key={o.key} check={!flat && first === o.key} onClick={() => set(o.key === 'ms' && !second ? [] : [o.key, ...[second, third].filter((k): k is string => !!k && k !== o.key)])}>{o.label}</MenuItem>
      ))}
      {onFlat && <MenuItem check={!!flat} note="親子もまとめず一列に" onClick={() => onFlat(true)}>フラット</MenuItem>}
      {!flat && (
        <>
          <div className="t">2段目（1段目の中を分ける）</div>
          <MenuItem check={!second} onClick={() => set(first === 'ms' ? [] : [first])}>なし</MenuItem>
          {options.filter(o => o.key !== first).map(o => (
            <MenuItem key={o.key} check={second === o.key} onClick={() => set([first, o.key, ...(third && third !== o.key ? [third] : [])])}>{o.label}</MenuItem>
          ))}
          {second && (
            <>
              <div className="t">3段目（2段目の中を分ける）</div>
              <MenuItem check={!third} onClick={() => set([first, second])}>なし</MenuItem>
              {options.filter(o => o.key !== first && o.key !== second).map(o => (
                <MenuItem key={o.key} check={third === o.key} onClick={() => set([first, second, o.key])}>{o.label}</MenuItem>
              ))}
            </>
          )}
        </>
      )}
    </Menu>
  )
}
