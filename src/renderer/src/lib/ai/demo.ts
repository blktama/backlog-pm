// デモ用のAIの代わり：ChatGPTにつながず、決まった言葉に決まった道具の呼び出しで答える（画面と道具の流れを試すため）。
// 本物のAIのような解釈はしない
import type { AiItem, AiRequest, AiResult } from '../../../../shared/ai.ts'
import type { Engine } from './session.ts'

const NOTE = '（デモ：AIの代わりに、決まった応答を返しています）'

const lastUserRaw = (items: AiItem[]) => ([...items].reverse().find(x => 'role' in x && x.role === 'user') as { content: string } | undefined)?.content ?? ''
/** 利用者の発言（画面の説明を除いた部分） */
const lastUser = (items: AiItem[]) => { const c = lastUserRaw(items); const i = c.indexOf('[利用者の発言]\n'); return { content: i >= 0 ? c.slice(i + 8) : c } }
const screen = (items: AiItem[]) => lastUserRaw(items).split('[利用者の発言]')[0]

function nextMonth(note: string): { from: string; to: string } {
  const m = note.match(/今日：(\d{4})\/(\d{2})/)
  const y = Number(m?.[1] ?? 2027), mo = Number(m?.[2] ?? 1)
  const ny = mo === 12 ? y + 1 : y, nm = mo === 12 ? 1 : mo + 1
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate()
  const p = (n: number) => String(n).padStart(2, '0')
  return { from: `${ny}-${p(nm)}-01`, to: `${ny}-${p(nm)}-${p(last)}` }
}

const selectedKey = (note: string) => note.match(/選んでいる課題：([A-Z][A-Z0-9_]*-\d+)/)?.[1]

let n = 0
const call = (name: string, args: object): AiResult => ({ ok: true, text: '', calls: [{ call_id: `demo${++n}`, name, arguments: JSON.stringify(args) }] })

function decide(items: AiItem[]): AiResult {
  const last = items[items.length - 1]
  const note = screen(items)
  // 道具の結果を受けたあと
  if ('type' in last && last.type === 'function_call_output') {
    const fc = [...items].reverse().find(x => 'type' in x && x.type === 'function_call' && x.call_id === last.call_id) as { name: string } | undefined
    let o
    try {
      o = JSON.parse(last.output)
    } catch {
      return { ok: true, text: `結果を読めませんでした。${NOTE}`, calls: [] }
    }
    if (o.error) return { ok: true, text: `できませんでした：${o.error}`, calls: [] }
    switch (fc?.name) {
      case 'workload': {
        const rows: string[] = []
        for (const p of o.people.slice(0, 5)) {
          const top = [...p.weeks].sort((a: { hours: number }, b: { hours: number }) => b.hours - a.hours)[0]
          rows.push(`| ${p.person} | ${p.totalHours}h | ${top?.week ?? ''}（${top?.hours ?? 0}h） | ${(top?.issues ?? []).slice(0, 3).map((i: { key: string }) => i.key).join('、')} | ${top?.free ?? ''} |`)
        }
        return { ok: true, calls: [], text: `${o.period} の負荷です。\n\n| 人 | 期間の合計 | いちばん重い週 | 主な課題 | 余裕 |\n|---|---|---|---|---|\n${rows.join('\n')}\n\n稼働時間が未設定のため、余裕は「不明」です。${NOTE}` }
      }
      case 'assignee_candidates': {
        const c = o.candidates.filter((x: { current: boolean }) => !x.current).slice(0, 3)
        return { ok: true, calls: [], text: `${o.issue.key} の期間（${o.period}）で抱えている時間が少ない順です。\n\n${c.map((x: { name: string; hoursInPeriod: number; overlapping: number; free: unknown }) => `- ${x.name}：${x.hoursInPeriod}h（重なる課題 ${x.overlapping}件、余裕 ${x.free}）`).join('\n')}\n\nどなたにしますか？「〇〇さんで」と答えてください。${NOTE}` }
      }
      case 'plan_reschedule':
        return call('propose_changes', { title: `${o.issue.key} を ${o.proposed.start} からにずらす`, changes: [{ key: o.issue.key, start: o.proposed.start, due: o.proposed.due }] })
      case 'propose_changes':
        return { ok: true, calls: [], text: `差分（${o.proposal_id}）を出しました。${o.warnings.length ? `\n\n影響：\n${o.warnings.map((s: string) => `- ${s}`).join('\n')}\n\n後続・マイルストーンは動かしていません。` : ''}よければ「それでお願い」と言ってください。${NOTE}` }
      case 'apply_proposal':
        return { ok: true, calls: [], text: `${o.result}${NOTE}` }
    }
    return { ok: true, calls: [], text: `結果を受け取りました。${NOTE}` }
  }
  const q = lastUser(items)?.content ?? ''
  const key = q.match(/[A-Z][A-Z0-9_]*-\d+/)?.[0] ?? selectedKey(note)
  if (/お願い|反映/.test(q)) {
    const outs = items.filter(x => 'type' in x && x.type === 'function_call_output').flatMap(x => { try { return [JSON.parse((x as { output: string }).output)] } catch { return [] } })
    const pid = [...outs].reverse().find(o => o.proposal_id)?.proposal_id
    return pid ? call('apply_proposal', { proposal_id: pid }) : { ok: true, calls: [], text: `反映する提案がありません。${NOTE}` }
  }
  const who = q.match(/(\S+?)さんで/)?.[1]
  if (who && key) {
    // 名前の続き（「高橋」→「高橋 由衣」）は、画面のメンバーか、前に出した候補から探す
    const outs = items.flatMap(x => ('type' in x && x.type === 'function_call_output' ? [x.output] : [])).join('\n')
    const full = note.match(new RegExp(`メンバー：.*?(${who}[^、\\n]*)`))?.[1] ?? outs.match(new RegExp(`"name":"(${who}[^"]*)"`))?.[1] ?? who
    return call('propose_changes', { title: `${key} の担当を ${who} に`, changes: [{ key, assignee: full }] })
  }
  if (/負荷/.test(q)) return call('workload', nextMonth(note))
  if (/振り|担当/.test(q)) return key ? call('assignee_candidates', { key }) : { ok: true, calls: [], text: `どの課題ですか？ガントで課題を選んでから話しかけてください。${NOTE}` }
  if (/スライド|ずら|来月/.test(q)) return key ? call('plan_reschedule', { key, earliest_start: nextMonth(note).from }) : { ok: true, calls: [], text: `どの課題ですか？ガントで課題を選んでください。${NOTE}` }
  return { ok: true, calls: [], text: `デモでは「来月、誰に負荷が集中してる？」「このタスクを余裕のある人に振り直して」「このタスクを来月以降にスライドして」「それでお願い」に答えられます。${NOTE}` }
}

export const demoEngine: Engine = {
  async respond(req: AiRequest, onDelta) {
    await new Promise(r => setTimeout(r, 250))
    const r = decide(req.input)
    if (r.ok && r.text) {
      // 少しずつ出す（本物と同じ見え方を試すため）
      for (let i = 0; i < r.text.length; i += 12) {
        onDelta(r.text.slice(i, i + 12))
        await new Promise(res => setTimeout(res, 15))
      }
    }
    return r
  },
  cancel() {}
}
