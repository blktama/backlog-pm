// 初回起動：Backlogのスペースに接続する（モック setup）
import { useState } from 'react'
import { addSpace } from '../store/data.ts'
import { errorText } from '../lib/backlog.ts'
import { SpaceForm } from './SettingsView.tsx'
import { SyncStart } from '../components/SettingsSync.tsx'
import { useSettings } from '../store/settings.ts'

export function SetupView() {
  // 設定ファイルを読み込んだあとは、そのスペースのAPIキーを入れてもらう
  const waiting = useSettings(s => s.waiting)
  const drop = useSettings(s => s.dropWaiting)
  const w = waiting[0]
  if (w)
    return (
      <main className="main">
        <div className="setup">
          <div className="card">
            <span className="logo big" />
            <h3>{w.host} のAPIキー</h3>
            <p className="s">設定ファイルを読み込みました。このパソコンで使う自分のAPIキーを入れると、読み込んだ設定どおりに表示します。<br />APIキーはこのPCの中に暗号化して保存します。</p>
            <SpaceForm key={w.origin} submitLabel="接続する" wide fixedUrl={w.origin} />
            <p className="note">
              Backlogの「個人設定 → API」で発行できます。
              <button type="button" className="linklike" onClick={() => drop(w.origin)}>{waiting.length > 1 ? 'このスペースは使わない（次へ）' : 'このスペースは使わない'}</button>
            </p>
          </div>
        </div>
      </main>
    )
  return (
    <main className="main">
      <div className="setup">
        <div className="card">
          <span className="logo big" />
          <h3>Backlogに接続</h3>
          <p className="s">スペースのURLと、自分のAPIキーを入れてください。<br />APIキーはこのPCの中に暗号化して保存します。</p>
          <SpaceForm submitLabel="接続する" wide />
          <p className="note">Backlogの「個人設定 → API」で発行できます。キーの権限は持ち主と同じです。</p>
          <SyncStart />
        </div>
      </div>
    </main>
  )
}

/** 接続の失敗を、入力欄の下に出す文と、原因の欄（url／key）にする */
export function connectError(e: Awaited<ReturnType<typeof addSpace>>): { text: string; field: 'url' | 'key' | null } | null {
  if (!e) return null
  if (e.kind === 'input') return { text: e.message, field: e.message.includes('URL') ? 'url' : 'key' }
  if (e.kind === 'auth') return { text: 'APIキーが正しくありません。Backlogの「個人設定 → API」で確かめてください', field: 'key' }
  if (e.kind === 'notfound') return { text: 'スペースが見つかりません。URLを確かめてください', field: 'url' }
  return { text: errorText(e), field: null }
}

export function useConnect() {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<ReturnType<typeof connectError>>(null)
  const connect = async (url: string, key: string): Promise<boolean> => {
    setBusy(true)
    setErr(null)
    const e = await addSpace(url, key)
    setBusy(false)
    setErr(connectError(e))
    return !e
  }
  // 入力し直したら、欄の赤は消す（文は残す）
  const touched = (field: 'url' | 'key') => setErr(e => (e && e.field === field ? { ...e, field: null } : e))
  return { busy, err, connect, touched }
}
