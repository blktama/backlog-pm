// メインプロセスと画面の間でやりとりする型（APIキーそのものは画面に渡さない）
import type { Form } from './writes'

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

export type Method = 'GET' | 'PATCH' | 'POST'
export type Query = Record<string, string | number | (string | number)[]>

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
  saveFile(name: string, kind: 'html' | 'xlsx', data: string | Uint8Array): Promise<string | null>
  /** HTMLをPDFか画像（PNG）にして、保存先を選んでもらって保存する。やめたときは null */
  render(name: string, kind: 'pdf' | 'png', html: string): Promise<string | null>
  /** 保存したファイルを開く・フォルダで表示する */
  openFile(path: string): Promise<void>
  showFile(path: string): Promise<void>
  /** 同梱フォントの中身（base64）。HTMLに埋め込むため */
  fontData(urls: string[]): Promise<Record<string, string>>
}
