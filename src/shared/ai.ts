// AI相談（ChatGPTプラン）でメインプロセスと画面の間でやりとりする型。トークンは画面に渡さない

/**
 * ChatGPTプランでAIを使えるか（サインインできたことと、推論が使えることは別に確かめる）
 * - unchecked：まだ確かめていない
 * - ok：モデル一覧と短い問い合わせが通った
 * - no_scope：サインインはできたが、プランの利用を許可されていない（同意の画面で外した等）
 * - not_eligible：このアカウント・ワークスペース・地域ではプランで使えない
 * - limit：利用の上限に達した
 * - unavailable：一時的に使えない（あとでもう一度）
 * - error：そのほかの失敗
 */
export type AiPlan = 'unchecked' | 'ok' | 'no_scope' | 'not_eligible' | 'limit' | 'unavailable' | 'error'

export interface AiModel { slug: string; name: string }

export interface AiStatus {
  /** この版のアプリでAIの接続を使えるか（デモ・トークンを安全に保存できない環境では false） */
  available: boolean
  signedIn: boolean
  email?: string
  name?: string
  plan: AiPlan
  /** 確かめた結果の説明（失敗の理由など） */
  planMessage?: string
  models: AiModel[]
  model?: string
  /** 最後に確かめた時刻（ms） */
  checkedAt?: number
  /** 初回の案内（ChatGPTプランを使います）を見た */
  welcomed: boolean
}

/** 会話の1項目（Responses API の input の形のうち、使うものだけ） */
export type AiItem =
  | { role: 'user' | 'assistant' | 'developer'; content: string }
  | { type: 'function_call'; call_id: string; name: string; arguments: string }
  | { type: 'function_call_output'; call_id: string; output: string }

export interface AiTool {
  type: 'function'
  name: string
  description: string
  parameters: Record<string, unknown>
}

export interface AiRequest {
  /** 画面側で付ける問い合わせの番号（途中の文字を受け取る・止めるため） */
  id: string
  instructions: string
  input: AiItem[]
  tools: AiTool[]
}

export interface AiCall { call_id: string; name: string; arguments: string }

export type AiResult =
  | { ok: true; text: string; calls: AiCall[] }
  | { ok: false; error: { code: string; message: string; plan?: AiPlan } }

/** ChatGPTの利用状況の画面（上限の確認・アプリごとの上限の設定） */
export const USAGE_URL = 'https://chatgpt.com/settings/usage'
