// メインプロセスと画面の間でやりとりする型（APIキーそのものは画面に渡さない）
import type { Form } from './writes'
import type { AiRequest, AiResult, AiStatus } from './ai'

/** 登録したスペース。origin は 'https://example.backlog.jp' */
export interface Space {
  origin: string
  /** 表示用のホスト名（example.backlog.jp） */
  host: string
  /** APIキーの持ち主 */
  userId: number
  userName: string
}

export type ApiErrorKind = 'net' | 'auth' | 'perm' | 'notfound' | 'limit' | 'input' | 'other'
export interface ApiError { kind: ApiErrorKind; status?: number; message: string }
export type ApiResult<T = unknown> = { ok: true; data: T } | { ok: false; error: ApiError }

export type Method = 'GET' | 'PATCH' | 'POST' | 'DELETE'
export type Query = Record<string, string | number | (string | number)[]>

/** GitHubのリリースにある新しい版 */
export interface UpdateInfo {
  version: string
  /** 今の版 */
  current: string
  /** リリースの説明（変更点） */
  notes: string
  /** リリースのページ */
  url: string
  /** このPCでそのまま入れ替えられるか（できなければリリースのページを開いてもらう） */
  canInstall: boolean
  /** 前回の入れ替えに失敗した（手で入れてもらう） */
  failed?: boolean
}

export interface Bridge {
  platform: string
  /** デモ（Backlogにつながず、デモデータで動かす）。起動オプション --demo */
  demo: boolean
  spaces(): Promise<Space[]>
  /** スペースを追加（すでにあればAPIキーを差し替える）。接続を確かめてから保存する */
  addSpace(url: string, apiKey: string): Promise<ApiResult<Space>>
  removeSpace(origin: string): Promise<void>
  api<T = unknown>(origin: string, method: Method, path: string, query?: Query, form?: Form): Promise<ApiResult<T>>
  /** 保存先を選んでもらって保存する。やめたときは null */
  saveFile(name: string, kind: 'html' | 'xlsx' | 'json', data: string | Uint8Array): Promise<string | null>
  /** HTMLをPDFか画像（PNG）にして、保存先を選んでもらって保存する。やめたときは null */
  render(name: string, kind: 'pdf' | 'png', html: string): Promise<string | null>
  /** 保存したファイルを開く・フォルダで表示する */
  openFile(path: string): Promise<void>
  showFile(path: string): Promise<void>
  /** 同梱フォントの中身（base64）。HTMLに埋め込むため */
  fontData(urls: string[]): Promise<Record<string, string>>
  /** 新しい版があるか（なければ null） */
  checkUpdate(): Promise<UpdateInfo | null>
  /** 新しい版を取ってきて確かめる（入れ替えはまだ。この間も使える） */
  prepareUpdate(): Promise<{ ok: true } | { ok: false; message: string }>
  /** 確かめた新しい版に入れ替える。始められたらアプリは終了し、入れ替えたあと起動し直す */
  applyUpdate(): Promise<{ ok: true } | { ok: false; message: string }>
  /** 取ってくる途中の割合（0〜1）。止めるときは返り値を呼ぶ */
  onUpdateProgress(cb: (p: number) => void): () => void
  /** リリースのページなど（httpsのみ）を既定のブラウザで開く */
  openUrl(url: string): Promise<void>
  /** 画面全体の倍率（1＝100%）。文字・行・バーがまとめて大きく・小さくなる */
  setZoom(factor: number): void
  /** AI相談（ChatGPTプラン）。トークンはメインプロセスの中だけで扱う */
  ai: AiBridge
}

export interface AiBridge {
  status(): Promise<AiStatus>
  /** ブラウザでサインインしてもらう（consent：同意の画面を出し直す） */
  signIn(consent?: boolean): Promise<{ ok: true } | { ok: false; message: string }>
  cancelSignIn(): Promise<void>
  /** プランでAIを使えるかを実際に確かめる（モデル一覧と短い問い合わせ） */
  check(): Promise<AiStatus>
  signOut(): Promise<void>
  setModel(slug: string): Promise<void>
  welcomed(): Promise<void>
  respond(req: AiRequest): Promise<AiResult>
  cancel(id: string): Promise<void>
  /** ChatGPTの利用状況の画面を開く */
  openUsage(): Promise<void>
  /** 応答の途中の文字 */
  onDelta(cb: (id: string, s: string) => void): () => void
}
