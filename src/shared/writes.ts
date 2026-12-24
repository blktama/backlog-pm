// 画面からBacklogへ書き込める内容の検査（メインプロセスで使う）。
// 画面側に不具合があっても、課題の更新・追加以外は書き換えず、項目ごとに値の形を確かめる

/** 送る項目。配列は「milestoneId[]」のように同じ名前で複数送る */
export type Form = Record<string, string | string[]>

const DATE = /^(\d{4}-\d{2}-\d{2})?$/
const ID = /^(\d{1,12})?$/
const HOURS = /^(\d{1,6}(\.\d{1,2})?)?$/
const SUMMARY = (v: string | string[]) => typeof v === 'string' && v.trim().length > 0 && v.length <= 255 && !/[\r\n]/.test(v)
const NONEMPTY_ID = (v: string | string[]) => typeof v === 'string' && /^\d{1,12}$/.test(v)
const IDS = (max: number) => (v: string | string[]) => Array.isArray(v) && v.length <= max && v.every(x => typeof x === 'string' && /^\d{1,12}$/.test(x))
const TEXT = (max: number) => (v: string | string[]) => typeof v === 'string' && v.length <= max

/** 課題の更新・追加で共通に書ける項目と、値の形 */
const COMMON: Record<string, (v: string | string[]) => boolean> = {
  startDate: v => typeof v === 'string' && DATE.test(v),
  dueDate: v => typeof v === 'string' && DATE.test(v),
  assigneeId: v => typeof v === 'string' && ID.test(v),
  estimatedHours: v => typeof v === 'string' && HOURS.test(v),
  actualHours: v => typeof v === 'string' && HOURS.test(v),
  parentIssueId: v => typeof v === 'string' && ID.test(v),
  'milestoneId[]': IDS(20),
  'categoryId[]': IDS(100),
  'versionId[]': IDS(100),
  description: TEXT(100000)
}
/** 更新だけで書ける項目 */
const PATCH_ONLY: Record<string, (v: string | string[]) => boolean> = {
  statusId: NONEMPTY_ID,
  summary: SUMMARY,
  issueTypeId: NONEMPTY_ID,
  priorityId: NONEMPTY_ID,
  resolutionId: v => typeof v === 'string' && ID.test(v),
  /** 変更と一緒に残すコメント */
  comment: TEXT(100000)
}
/** 追加だけで書ける項目（必須のもの） */
const POST_REQUIRED: Record<string, (v: string | string[]) => boolean> = {
  projectId: v => typeof v === 'string' && /^\d{1,12}$/.test(v),
  summary: SUMMARY,
  issueTypeId: NONEMPTY_ID,
  priorityId: NONEMPTY_ID
}
/** 追加だけで書ける項目（任意のもの） */
const POST_OPTIONAL: Record<string, (v: string | string[]) => boolean> = {}
/**
 * カスタム属性：文字・文章・数値・日付・1つ選ぶリストは customField_ID、複数選ぶものは customField_ID[]（選択肢のID）、
 * 「その他」の入力は customField_ID_otherValue
 */
function customOk(k: string, v: string | string[]): boolean {
  if (/^customField_\d{1,12}$/.test(k)) return TEXT(100000)(v)
  if (/^customField_\d{1,12}\[\]$/.test(k)) return IDS(100)(v)
  if (/^customField_\d{1,12}_otherValue$/.test(k)) return TEXT(1000)(v)
  return false
}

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

/** マイルストーンの追加（POST /api/v2/projects/ID/versions）として送ってよいか。名前は必須 */
const VERSION: Record<string, (v: string | string[]) => boolean> = {
  name: SUMMARY,
  startDate: v => typeof v === 'string' && DATE.test(v),
  releaseDueDate: v => typeof v === 'string' && DATE.test(v),
  description: TEXT(10000)
}
export function versionPostAllowed(path: string, form: unknown): form is Form {
  if (!/^\/api\/v2\/projects\/\d{1,12}\/versions$/.test(path) || !plain(form)) return false
  return Object.hasOwn(form, 'name') && Object.keys(form).every(k => rule(VERSION, k)?.(form[k]) ?? false)
}

/** 1つのマイルストーンのパス（/api/v2/projects/ID/versions/ID） */
const VERSION_ONE = /^\/api\/v2\/projects\/\d{1,12}\/versions\/\d{1,12}$/
const VERSION_PATCH: Record<string, (v: string | string[]) => boolean> = {
  ...VERSION,
  /** 完了（アーカイブ） */
  archived: v => v === 'true' || v === 'false'
}
/** マイルストーンの更新（PATCH /api/v2/projects/ID/versions/ID）として送ってよいか。Backlogの決まりで名前は毎回必須 */
export function versionPatchAllowed(path: string, form: unknown): form is Form {
  if (!VERSION_ONE.test(path) || !plain(form)) return false
  return Object.hasOwn(form, 'name') && Object.keys(form).every(k => rule(VERSION_PATCH, k)?.(form[k]) ?? false)
}
/** マイルストーンの削除（DELETE /api/v2/projects/ID/versions/ID）として送ってよいか。送る項目はない */
export function versionDeleteAllowed(path: string, form: unknown): boolean {
  return VERSION_ONE.test(path) && (form == null || (plain(form) && Object.keys(form).length === 0))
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
