// 画面で扱うデータの型（Backlogの課題・マイルストーンを画面用に整えたもの）

/** 標準の4つ＋スペースで追加した状態（名前そのまま） */
export type StatusName = '未対応' | '処理中' | '処理済み' | '完了' | (string & {})

export interface Project {
  key: string
  name: string
  color: string
  /** 属するスペース（例 example.backlog.jp）。デモでは省略 */
  host?: string
  /** BacklogのプロジェクトID。デモでは省略 */
  id?: number
}

export interface Milestone {
  id: number
  projectKey: string
  name: string
  /** 期日 'YYYY-MM-DD'（未設定ならnull） */
  due: string | null
  /** 開始日 'YYYY-MM-DD'（Backlogで設定していれば） */
  start?: string | null
  /** 説明（大線表の備考に出す） */
  description?: string
}

export interface Issue {
  key: string
  projectKey: string
  summary: string
  /** 詳細（本文）。画面で読むためだけに持つ。AI相談には送らない */
  description?: string
  /** 担当者のフルネーム（未割当はnull） */
  assignee: string | null
  status: StatusName
  /** 追加した状態の色（標準の4つは画面側の色を使うので持たない） */
  statusColor?: string
  milestoneId: number | null
  parentKey: string | null
  /** 予定 */
  start: string | null
  due: string | null
  /** 実績（カスタム属性） */
  actualStart: string | null
  actualEnd: string | null
  /** 工数h */
  estimatedHours: number | null
  actualHours: number | null
  /** 先行課題のキー（カスタム属性） */
  predecessors: string[]
  /** 種別・カテゴリー（複数可）・優先度（Backlog標準） */
  issueType: string | null
  categories: string[]
  priority: Priority | null
  /** 1つだけ選ぶリスト型のカスタム属性の値（属性のID→選んだ項目の名前）。まとめ方に使う */
  attrs?: Record<number, string>
  /** カスタム属性の表示用の値（属性の名前→文字。列に出す） */
  cf?: Record<string, string>
}

export type Priority = '高' | '中' | '低'

export interface Member {
  name: string
}
