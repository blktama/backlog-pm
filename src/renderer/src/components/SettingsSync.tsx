// 別のパソコンと設定をそろえる：設定ファイルの書き出し・読み込み（設定画面と、最初の接続画面から使う）
import { useRef, useState } from 'react'
import { DEMO, useData } from '../store/data.ts'
import { useSettings } from '../store/settings.ts'
import { UI_MIN_VERSION, useUi } from '../store/ui.ts'
import { useAiPrefs } from '../store/ai.ts'
import { BACKUP_MAX, backupFileName, buildBackup, mergeBackup, parseBackup, type Expect, type Stored } from '../lib/backup.ts'

const readStored = (name: string): Stored | null => {
  try {
    const v = JSON.parse(localStorage.getItem(name) ?? 'null')
    return v && typeof v === 'object' ? (v as Stored) : null
  } catch {
    return null
  }
}
const names = () => ({ settings: useSettings.persist.getOptions().name!, ui: useUi.persist.getOptions().name!, ai: useAiPrefs.persist.getOptions().name! })
const versions = () => ({ settings: useSettings.persist.getOptions().version ?? 0, ui: useUi.persist.getOptions().version ?? 0, ai: useAiPrefs.persist.getOptions().version ?? 0 })

/** まだ一度も保存していなければ、初期値を今の版で書き出す */
const current = (name: string, version: number, init: object): Stored => readStored(name) ?? { state: init as Record<string, unknown>, version }

/** 書き出す。保存したファイルのパス（やめたら null） */
async function exportSettings(): Promise<string | null> {
  const n = names()
  const v = versions()
  const b = buildBackup(
    useData.getState().spaces,
    current(n.settings, v.settings, useSettings.getInitialState()),
    current(n.ui, v.ui, useUi.getInitialState()),
    __APP_VERSION__,
    DEMO,
    new Date(),
    current(n.ai, v.ai, useAiPrefs.getInitialState())
  )
  const text = JSON.stringify(b, null, 2)
  const file = backupFileName()
  if (window.bpm) return window.bpm.saveFile(file, 'json', text)
  // デモ（ブラウザ）はダウンロードにする
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  a.download = `${file}.json`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  return `${file}.json`
}

/** ファイルを選んで読み込む。読み込めたら画面を読み込み直す */
function useImport() {
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)
  const onFile = async (f: File | undefined) => {
    if (input.current) input.current.value = ''
    if (!f) return
    setError(null)
    if (f.size > BACKUP_MAX) return setError('ファイルが大きすぎます')
    let text: string
    try {
      text = await f.text()
    } catch {
      return setError('ファイルを読めませんでした')
    }
    const v = versions()
    const ex: Expect = {
      demo: DEMO,
      settings: { version: v.settings, init: useSettings.getInitialState() as unknown as Record<string, unknown> },
      ui: { version: v.ui, minVersion: Math.min(UI_MIN_VERSION, v.ui), init: useUi.getInitialState() as unknown as Record<string, unknown> },
      ai: { version: v.ai, init: useAiPrefs.getInitialState() as unknown as Record<string, unknown> }
    }
    const b = parseBackup(text, ex)
    if (typeof b === 'string') return setError(b)
    const when = new Date(b.exportedAt)
    const hosts = b.spaces.map(s => s.host).join('、') || 'なし'
    if (!confirm(`この設定を読み込みますか？\n\n書き出した日時：${isNaN(+when) ? '不明' : when.toLocaleString('ja-JP')}\nスペース：${hosts}\n\nプロジェクト・区切り・人・保存した表示・表示設定は、このファイルの内容に置き換わります（画面の明るさなど、このPCだけの設定は残ります）。`)) return
    const n = names()
    const merged = mergeBackup(b, { settings: readStored(n.settings), ui: readStored(n.ui), ai: readStored(n.ai) }, useData.getState().spaces.map(s => s.origin))
    const before = { settings: localStorage.getItem(n.settings), ui: localStorage.getItem(n.ui), ai: localStorage.getItem(n.ai) }
    try {
      localStorage.setItem(n.settings, JSON.stringify(merged.settings))
      localStorage.setItem(n.ui, JSON.stringify(merged.ui))
      if (merged.ai) localStorage.setItem(n.ai, JSON.stringify(merged.ai))
    } catch {
      // 書ききれなければ元に戻す（新旧が混ざらないように）
      const put = (k: string, s: string | null) => (s === null ? localStorage.removeItem(k) : localStorage.setItem(k, s))
      try { put(n.settings, before.settings); put(n.ui, before.ui); put(n.ai, before.ai) } catch { /* 戻せなくても今の画面の設定は残っている */ }
      return setError('設定を保存できませんでした')
    }
    // 読み込み直すまでに動いている画面が古い設定を書き戻さないよう、保存先を捨て場に替えてから読み込み直す
    useSettings.persist.setOptions({ name: 'bpm-discard-settings' })
    useUi.persist.setOptions({ name: 'bpm-discard-ui' })
    useAiPrefs.persist.setOptions({ name: 'bpm-discard-ai' })
    location.reload()
  }
  const picker = <input ref={input} type="file" accept=".json,application/json" hidden onChange={e => void onFile(e.target.files?.[0])} />
  return { open: () => input.current?.click(), picker, error }
}

/** 設定画面の「別のパソコンと設定をそろえる」 */
export function SyncSection() {
  const imp = useImport()
  const [saved, setSaved] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const doExport = async () => {
    setBusy(true)
    try {
      setSaved(await exportSettings())
    } finally {
      setBusy(false)
    }
  }
  return (
    <section>
      <h4>別のパソコンと設定をそろえる</h4>
      <p className="s">
        プロジェクト・区切り・人・保存した表示・プロジェクトごとの表示設定を1つのファイルにします。Googleドライブのフォルダなどに置けば、別のパソコン（Windows・Mac）で読み込めます。<br />
        APIキーはファイルに入りません。読み込んだパソコンで、スペースごとに一度だけ入れてください。
      </p>
      <div className="syncb">
        <button type="button" className="btn" disabled={busy} onClick={() => void doExport()}><i className="ti ti-download" />設定を書き出す…</button>
        <button type="button" className="btn" onClick={imp.open}><i className="ti ti-upload" />設定を読み込む…</button>
        {imp.picker}
      </div>
      {saved && !imp.error && <p className="s syncm"><i className="ti ti-check" />書き出しました：{saved}</p>}
      {imp.error && <div className="formerr" role="alert">{imp.error}</div>}
    </section>
  )
}

/** 最初の接続画面の「別のパソコンで書き出した設定から始める」 */
export function SyncStart() {
  const imp = useImport()
  return (
    <>
      <button type="button" className="linklike syncst" onClick={imp.open}><i className="ti ti-upload" />別のパソコンで書き出した設定から始める</button>
      {imp.picker}
      {imp.error && <div className="formerr" role="alert">{imp.error}</div>}
    </>
  )
}
