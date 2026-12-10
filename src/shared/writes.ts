// 画面からBacklogへ書き込める内容の検査（メインプロセスで使う）。
// 画面側に不具合があっても、課題の決まった項目以外は書き換えないようにする

/** 送る項目。配列は「milestoneId[]」のように同じ名前で複数送る */
export type Form = Record<string, string | string[]>

const DATE = /^(\d{4}-\d{2}-\d{2})?$/
const ID = /^(\d{1,12})?$/
const HOURS = /^(\d{1,6}(\.\d{1,2})?)?$/

/** 課題の更新・追加で共通に書ける項目と、値の形 */
const COMMON: Record<string, (v: string | string[]) => boolean> = {
  startDate: v => typeof v === 'string' && DATE.test(v),
  dueDate: v => typeof v === 'string' && DATE.test(v),
  assigneeId: v => typeof v === 'string' && ID.test(v),
  estimatedHours: v => typeof v === 'string' && HOURS.test(v),
  actualHours: v => typeof v === 'string' && HOURS.test(v),
  parentIssueId: v => typeof v === 'string' && ID.test(v),
  'milestoneId[]': v => Array.isArray(v) && v.length <= 1 && v.every(x => typeof x === 'string' && /^\d{1,12}$/.test(x))
}
/** 更新だけで書ける項目 */
const PATCH_ONLY: Record<string, (v: string | string[]) => boolean> = {
  statusId: v => typeof v === 'string' && /^\d{1,12}$/.test(v)
}
/** 追加だけで書ける項目（必須のもの） */
const POST_REQUIRED: Record<string, (v: string | string[]) => boolean> = {
  projectId: v => typeof v === 'string' && /^\d{1,12}$/.test(v),
  summary: v => typeof v === 'string' && v.trim().length > 0 && v.length <= 255 && !/[\r\n]/.test(v),
  issueTypeId: v => typeof v === 'string' && /^\d{1,12}$/.test(v),
  priorityId: v => typeof v === 'string' && /^\d{1,12}$/.test(v)
}
/** 追加だけで書ける項目（任意のもの）。詳細説明は追加のときだけ書ける（既存の課題の説明は書き換えない） */
const POST_OPTIONAL: Record<string, (v: string | string[]) => boolean> = {
  description: v => typeof v === 'string' && v.length <= 100000
}
/** カスタム属性（先行課題＝文字列）。課題キーをカンマ区切りで */
const customOk = (k: string, v: string | string[]) => /^customField_\d{1,12}$/.test(k) && typeof v === 'string' && /^[A-Z0-9_,\-]{0,1000}$/.test(v)

/** 表に自分で書いた項目だけを引く（constructor など継承したものは通さない） */
const rule = (t: Record<string, (v: string | string[]) => boolean>, k: string) => (Object.hasOwn(t, k) ? t[k] : undefined)

function plain(form: unknown): form is Form {
  return !!form && typeof form === 'object' && !Array.isArray(form) && Object.getPrototypeOf(form) === Object.prototype
}

/** 課題の更新（PATCH /api/v2/issues/KEY）として送ってよいか */
export function patchAllowed(path: string, form: unknown): form is Form {
  if (!/^\/api\/v2\/issues\/[A-Z][A-Z0-9_]*-\d+$/.test(path) || !plain(form)) return false
  const keys = Object.keys(form)
  return keys.length > 0 && keys.every(k => (rule(COMMON, k) ?? rule(PATCH_ONLY, k))?.(form[k]) ?? customOk(k, form[k]))
}

/** 課題の追加（POST /api/v2/issues）として送ってよいか */
export function postAllowed(path: string, form: unknown): form is Form {
  if (path !== '/api/v2/issues' || !plain(form)) return false
  if (!Object.keys(POST_REQUIRED).every(k => Object.hasOwn(form, k) && POST_REQUIRED[k](form[k]))) return false
  return Object.keys(form).every(k => (rule(POST_REQUIRED, k) ?? rule(POST_OPTIONAL, k) ?? rule(COMMON, k))?.(form[k]) ?? customOk(k, form[k]))
}

/** 送る形（application/x-www-form-urlencoded）にする。空の配列は「空にする」として名前だけ送る */
export function encodeForm(form: Form): string {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(form)) {
    if (Array.isArray(v)) {
      if (!v.length) p.append(k, '')
      for (const x of v) p.append(k, x)
    } else p.append(k, v)
  }
  return p.toString()
}
