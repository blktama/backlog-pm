// 動作確認用の偽Backlog（手元だけで動くAPIサーバー）。中身はデモデータを Backlog API v2 の形にしたもの
// 使い方: node --experimental-strip-types scripts/fake-backlog.mjs [ポート]（既定 5781）
//   アプリの接続画面で URL http://127.0.0.1:5781 、APIキー a を64個 と入れる（手元のPCからしかつながらない）
// 操作（動作確認用）:
//   GET /__ctl?down=1        … 以後の要求を切断する（通信エラー）。down=0 で戻す
//   GET /__ctl?key=XXXX      … 正しいAPIキーを変える（認証エラー）
//   GET /__ctl?fail=KAN-23   … この課題の更新を403で失敗させる（カンマ区切り。空で解除）
//   GET /__ctl?state=1       … 今の課題の日付を返す
import http from 'node:http'
import { DEMO_ALL_PROJECTS, DEMO_FIELDS, DEMO_ISSUES, DEMO_MILESTONES, DEMO_USERS } from '../src/renderer/src/demo/data.ts'

const PORT = Number(process.argv[2] ?? 5781)
const ctl = { down: false, key: 'a'.repeat(64), fail: new Set() }

// 課題に数値IDを振る（親はIDで持つ）
const ids = new Map(DEMO_ISSUES.map((i, n) => [i.key, 1000 + n]))
const STATUS = { 未対応: 1, 処理中: 2, 処理済み: 3, 完了: 4 }
const PRIO = { 高: 2, 中: 3, 低: 4 }
const issues = DEMO_ISSUES.map(i => ({ ...i, updated: Date.parse('2026-12-01T00:00:00Z') }))
const proj = k => DEMO_ALL_PROJECTS.find(p => p.key === k)
const fieldsOf = k => DEMO_FIELDS[k] ?? []
// 担当者のID：プロジェクトのメンバーの並び順＋1
const userId = (k, name) => (DEMO_USERS[k] ?? []).indexOf(name) + 1
const TYPES = ['タスク', 'バグ', '要望', 'その他']

function toRaw(i) {
  const f = fieldsOf(i.projectKey)
  const cf = []
  for (const x of f) {
    const v = x.name === '実績開始日' ? i.actualStart : x.name === '実績終了日' ? i.actualEnd : x.name === '先行課題' ? i.predecessors.join(', ') || null : null
    cf.push({ id: x.id, fieldTypeId: x.typeId, name: x.name, value: v })
  }
  return {
    id: ids.get(i.key), projectId: proj(i.projectKey).id, issueKey: i.key, summary: i.summary,
    issueType: { name: i.issueType ?? 'タスク' }, priority: i.priority ? { id: PRIO[i.priority], name: i.priority } : { id: 3, name: '中' },
    status: { id: STATUS[i.status] ?? 1, name: i.status, color: '#ed8077' },
    assignee: i.assignee ? { id: userId(i.projectKey, i.assignee), name: i.assignee } : null,
    category: i.categories.map(name => ({ name })), milestone: i.milestoneId ? [{ id: i.milestoneId }] : [],
    startDate: i.start && `${i.start}T00:00:00Z`, dueDate: i.due && `${i.due}T00:00:00Z`,
    estimatedHours: i.estimatedHours, actualHours: i.actualHours,
    parentIssueId: i.parentKey ? ids.get(i.parentKey) : null, customFields: cf,
    updated: new Date(i.updated).toISOString()
  }
}

/** 更新・追加の項目を課題に反映する（Backlog API v2 の項目名） */
function apply(i, f) {
  const users = DEMO_USERS[i.projectKey] ?? []
  if (f.has('startDate')) i.start = f.get('startDate') || null
  if (f.has('dueDate')) i.due = f.get('dueDate') || null
  if (f.has('assigneeId')) i.assignee = users[Number(f.get('assigneeId')) - 1] ?? null
  if (f.has('statusId')) i.status = Object.keys(STATUS).find(k => STATUS[k] === Number(f.get('statusId'))) ?? i.status
  if (f.has('estimatedHours')) i.estimatedHours = f.get('estimatedHours') === '' ? null : Number(f.get('estimatedHours'))
  if (f.has('actualHours')) i.actualHours = f.get('actualHours') === '' ? null : Number(f.get('actualHours'))
  if (f.has('milestoneId[]')) i.milestoneId = Number(f.getAll('milestoneId[]').filter(Boolean)[0]) || null
  if (f.has('parentIssueId')) i.parentKey = [...ids].find(([, id]) => id === Number(f.get('parentIssueId')))?.[0] ?? null
  const pred = fieldsOf(i.projectKey).find(x => x.name === '先行課題')
  if (pred && f.has(`customField_${pred.id}`)) i.predecessors = f.get(`customField_${pred.id}`).split(',').filter(Boolean)
}

const send = (res, code, body) => {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}
const err = (res, code, message) => send(res, code, { errors: [{ message, code: 0 }] })

http.createServer((req, res) => {
  const u = new URL(req.url, `http://localhost:${PORT}`)
  if (u.pathname === '/__ctl') {
    if (u.searchParams.has('down')) ctl.down = u.searchParams.get('down') === '1'
    if (u.searchParams.has('key')) ctl.key = u.searchParams.get('key')
    if (u.searchParams.has('fail')) ctl.fail = new Set(u.searchParams.get('fail').split(',').filter(Boolean))
    return send(res, 200, u.searchParams.has('state') ? Object.fromEntries(issues.map(i => [i.key, [i.start, i.due, i.assignee, i.status, i.estimatedHours, i.actualHours, i.milestoneId, i.parentKey, i.predecessors.join(',')]])) : { ok: true, down: ctl.down })
  }
  if (ctl.down) return req.socket.destroy()
  if (u.searchParams.get('apiKey') !== ctl.key) return err(res, 401, 'Authentication failure.')
  const p = u.pathname
  let m
  if (p === '/api/v2/users/myself') return send(res, 200, { id: 1, userId: 'aoki', name: '青木' })
  if (p === '/api/v2/projects') return send(res, 200, DEMO_ALL_PROJECTS.map(x => ({ id: x.id, projectKey: x.key, name: x.name, archived: false })))
  if ((m = p.match(/^\/api\/v2\/projects\/(\d+)\/(versions|customFields|users|statuses|issueTypes)$/))) {
    const pr = DEMO_ALL_PROJECTS.find(x => x.id === Number(m[1]))
    if (!pr) return err(res, 404, 'No project.')
    if (m[2] === 'versions') return send(res, 200, DEMO_MILESTONES.filter(x => x.projectKey === pr.key).map(x => ({ id: x.id, projectId: pr.id, name: x.name, startDate: null, releaseDueDate: x.due && `${x.due}T00:00:00Z`, archived: false })))
    if (m[2] === 'customFields') return send(res, 200, fieldsOf(pr.key))
    if (m[2] === 'statuses') return send(res, 200, Object.entries(STATUS).map(([name, id]) => ({ id, projectId: pr.id, name, color: '#ed8077', displayOrder: id })))
    if (m[2] === 'issueTypes') return send(res, 200, TYPES.map((name, n) => ({ id: n + 1, projectId: pr.id, name })))
    return send(res, 200, (DEMO_USERS[pr.key] ?? []).map((name, n) => ({ id: n + 1, name })))
  }
  if (p === '/api/v2/issues' && req.method === 'GET') {
    const pid = Number(u.searchParams.get('projectId[]'))
    const since = u.searchParams.get('updatedSince')
    const offset = Number(u.searchParams.get('offset') ?? 0), count = Number(u.searchParams.get('count') ?? 20)
    const list = issues.filter(i => proj(i.projectKey).id === pid && (!since || i.updated >= Date.parse(since)))
    return send(res, 200, list.slice(offset, offset + count).map(toRaw))
  }
  if ((m = p.match(/^\/api\/v2\/issues\/([A-Z0-9_]+-\d+)$/)) && req.method === 'GET') {
    const i = issues.find(x => x.key === m[1])
    return i ? send(res, 200, toRaw(i)) : err(res, 404, 'No issue.')
  }
  if ((m = p.match(/^\/api\/v2\/issues\/([A-Z0-9_]+-\d+)$/)) && req.method === 'PATCH') {
    const i = issues.find(x => x.key === m[1])
    if (!i) return err(res, 404, 'No issue.')
    if (ctl.fail.has(i.key)) return err(res, 403, 'No permission.')
    let body = ''
    req.on('data', c => (body += c))
    req.on('end', () => {
      const f = new URLSearchParams(body)
      apply(i, f)
      i.updated = Date.now()
      // 実際のBacklogより少し遅くして、保存中の表示が見えるようにする
      setTimeout(() => send(res, 200, toRaw(i)), 150)
    })
    return
  }
  if (p === '/api/v2/issues' && req.method === 'POST') {
    let body = ''
    req.on('data', c => (body += c))
    req.on('end', () => {
      const f = new URLSearchParams(body)
      const pr = DEMO_ALL_PROJECTS.find(x => x.id === Number(f.get('projectId')))
      if (!pr || !f.get('summary') || !f.get('issueTypeId') || !f.get('priorityId')) return err(res, 400, 'Missing parameter.')
      const n = Math.max(0, ...issues.filter(x => x.projectKey === pr.key).map(x => Number(x.key.split('-')[1]))) + 1
      const i = { key: `${pr.key}-${n}`, projectKey: pr.key, summary: f.get('summary'), assignee: null, status: '未対応', milestoneId: null, parentKey: null, start: null, due: null,
        actualStart: null, actualEnd: null, estimatedHours: null, actualHours: null, predecessors: [], issueType: TYPES[Number(f.get('issueTypeId')) - 1] ?? 'タスク', categories: [],
        priority: Object.keys(PRIO).find(k => PRIO[k] === Number(f.get('priorityId'))) ?? '中', updated: Date.now() }
      ids.set(i.key, 1000 + ids.size)
      apply(i, f)
      issues.push(i)
      setTimeout(() => send(res, 201, toRaw(i)), 150)
    })
    return
  }
  err(res, 404, `No such API: ${req.method} ${p}`)
}).listen(PORT, '127.0.0.1', () => console.log(`偽Backlog http://127.0.0.1:${PORT}`))
