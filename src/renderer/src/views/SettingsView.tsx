// 設定：スペース（APIキー）・表示するプロジェクト・カスタム属性の対応付け（モック settings）。変えるとすぐ保存する
import { Fragment, useEffect, useState, type FormEvent } from 'react'
import { refreshAiStatus, useAi, useAiPrefs } from '../store/ai.ts'
import { DEMO, removeSpace, settingsChanged, useData } from '../store/data.ts'
import { useSettings, type PickedProject } from '../store/settings.ts'
import { FIELD_SPEC, errorText, type FieldMap } from '../lib/backlog.ts'
import { likeMatch } from '../lib/names.ts'
import { useConnect } from './SetupView.tsx'
import { SyncSection } from '../components/SettingsSync.tsx'
import { ACCENTS, LOOKS, useUi, type Accent } from '../store/ui.ts'
import { Seg } from '../components/parts.tsx'
import type { Space } from '../../../shared/bridge.ts'

/** 入力されたURLからホスト名だけ取り出す（APIキーの発行ページを開くため） */
function hostOf(url: string): string | null {
  const m = url.trim().replace(/^https?:\/\//i, '').match(/^([a-z0-9][a-z0-9-]*\.(backlog\.jp|backlog\.com|backlogtool\.com))(\/|$)/i)
  return m ? m[1].toLowerCase() : null
}

/** スペースのURLとAPIキーの入力欄。fixedUrl があればURLは変えない（APIキーの変更） */
export function SpaceForm({ submitLabel, wide, fixedUrl, onDone, onCancel }: { submitLabel: string; wide?: boolean; fixedUrl?: string; onDone?: () => void; onCancel?: () => void }) {
  const [url, setUrl] = useState(fixedUrl ?? '')
  const [key, setKey] = useState('')
  const [show, setShow] = useState(false)
  const { busy, err, connect, touched } = useConnect()
  const host = hostOf(url)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy || DEMO) return
    if (await connect(url, key)) onDone?.()
  }
  return (
    <form onSubmit={submit}>
      {/* 接続を確かめているあいだは入力を止める */}
      <fieldset className="plain" disabled={busy}>
        {!fixedUrl && (
          <>
            <label htmlFor="sp-url">スペースのURL</label>
            <div className={`inp ${err?.field === 'url' ? 'bad' : ''}`}>
              {!/^https?:\/\//i.test(url) && <span className="pre">https://</span>}
              <input id="sp-url" value={url} onChange={e => { setUrl(e.target.value); touched('url') }} placeholder="example.backlog.jp" autoFocus spellCheck={false}
                aria-invalid={err?.field === 'url'} aria-describedby={err ? 'sp-err' : undefined} />
            </div>
          </>
        )}
        <label htmlFor="sp-key">
          APIキー
          <button type="button" className="linklike" disabled={!host} title={host ? `${host} の個人設定（API）を開く` : '先にスペースのURLを入れてください'}
            onClick={() => window.open(`https://${host}/EditApiSettings.action`)}>
            APIキーの発行方法
          </button>
        </label>
        <div className={`inp ${err?.field === 'key' ? 'bad' : ''}`}>
          <input id="sp-key" type={show ? 'text' : 'password'} value={key} onChange={e => { setKey(e.target.value); touched('key') }} autoFocus={!!fixedUrl} spellCheck={false} autoComplete="off"
            aria-invalid={err?.field === 'key'} aria-describedby={err ? 'sp-err' : undefined} />
          <i className={`ti ti-eye${show ? '-off' : ''}`} role="button" tabIndex={0} aria-label={show ? 'APIキーを隠す' : 'APIキーを表示する'} title={show ? '隠す' : '表示する'}
            onClick={() => setShow(!show)} onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setShow(!show))} />
        </div>
        {err && <div className="formerr" id="sp-err" role="alert">{err.text}</div>}
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="submit" className={`btn pri ${wide ? 'wide' : ''}`} style={wide ? { flex: 1 } : undefined} disabled={busy || DEMO || !key.trim() || (!fixedUrl && !url.trim())} title={DEMO ? 'デモでは接続できません' : undefined}>
            {busy && <span className="spin-c sm" style={{ marginLeft: 0 }} />}
            {busy ? '接続しています…' : submitLabel}
          </button>
          {onCancel && <button type="button" className="btn" onClick={onCancel}>やめる</button>}
        </div>
      </fieldset>
    </form>
  )
}

type SetTab = 'backlog' | 'projects' | 'look' | 'ai' | 'sync'
const TABS: [SetTab, string, string][] = [
  ['backlog', 'Backlogとの接続', 'plug-connected'],
  ['projects', '表示するプロジェクト', 'list-check'],
  ['look', '画面', 'palette'],
  ['ai', 'AI相談', 'message-chatbot'],
  ['sync', '別のパソコンとそろえる', 'devices']
]
/** 最後に開いた種類（設定を開き直したときに同じところを出す） */
let lastTab: SetTab = 'backlog'

export function SettingsView() {
  const { spaces, spaceProjects, projects, users, load } = useData()
  const settings = useSettings()
  const [editing, setEditing] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  // 表示するプロジェクトの検索（% は何文字でも）
  const [pq, setPq] = useState('')

  const togglePick = (s: Space, p: PickedProject) => {
    const all = spaceProjects[s.origin]?.list ?? []
    const cur = settings.picked[s.origin] ?? []
    const on = cur.some(x => x.id === p.id)
    // 並びはスペースの一覧の順にそろえる
    const next = all.filter(x => (x.id === p.id ? !on : cur.some(c => c.id === x.id)))
    settings.setPicked(s.origin, next)
    // 変えたプロジェクトだけ読み直す（ほかは読み直さない）
    settingsChanged(p.key)
  }
  const setField = (s: Space, projectKey: string, projectId: number, field: keyof FieldMap, v: string) => {
    settings.setMap(s.origin, projectId, field, v === '' ? null : Number(v))
    settingsChanged(projectKey)
  }
  const remove = async (s: Space) => {
    // デモでは外せない（見た目はモックどおりにボタンを有効のまま出す）
    if (DEMO) return
    if (!confirm(`${s.host} の接続を外しますか？\nこのPCに保存したAPIキーを消します（Backlog側のキーは残ります）。`)) return
    await removeSpace(s.origin)
  }

  const [tab, setTabState] = useState<SetTab>(lastTab)
  const setTab = (t: SetTab) => { lastTab = t; setTabState(t) }

  // 対応付けで「なし」になっている属性の注意
  const warns = projects.flatMap(p => {
    const m = load[p.key]?.map
    if (!m) return []
    const miss = FIELD_SPEC.filter(f => m[f.id] === null)
    if (!miss.length) return []
    const what = miss.map(f => `「${f.name}」`).join('')
    const effect = [miss.some(f => f.id !== 'predecessors') && '実績のバー', miss.some(f => f.id === 'predecessors') && '先行・後続の矢印'].filter(Boolean).join('と')
    return [{ p, text: `${p.name}に${what}の属性がありません。${effect}は表示も編集もできません。` }]
  })

  return (
    <main className="main">
      <div className="top"><div className="crumb">設定</div></div>
      {/* 項目が増えたので、種類ごとに分けて1つずつ出す */}
      <nav className="settabs" role="tablist" aria-label="設定の種類">
        {TABS.map(([id, label, icon]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>
            <i className={`ti ti-${icon}`} />{label}
            {id === 'backlog' && warns.length > 0 && <span className="dotw" title="対応付けが「なし」の属性があります" />}
          </button>
        ))}
      </nav>
      <div className="set">
        {tab === 'backlog' && <>
        <section>
          <h4>スペース</h4>
          {spaces.map(s => {
            const sp = spaceProjects[s.origin]
            return (
              <Fragment key={s.origin}>
                <div className="sp1">
                  <span className="av">{s.host.slice(0, 1)}</span>
                  <div>
                    <b>{s.host}</b>
                    <small>
                      APIキーの持ち主：{s.userName}　
                      {sp?.error
                        ? <><span className="okd" style={{ background: 'var(--late)' }} /><span className="msg" title={errorText(sp.error)}>{errorText(sp.error)}</span></>
                        : <><span className="okd" />接続できています</>}
                    </small>
                  </div>
                  <button type="button" className="btn" onClick={() => setEditing(editing === s.origin ? null : s.origin)}>APIキーを変更</button>
                  <button type="button" className="btn icon" title={DEMO ? 'デモでは外せません' : 'このスペースの接続を外す'} onClick={() => remove(s)}><i className="ti ti-trash" /></button>
                </div>
                {editing === s.origin && (
                  <div className="spadd">
                    <SpaceForm submitLabel="変更する" fixedUrl={s.origin} onDone={() => setEditing(null)} onCancel={() => setEditing(null)} />
                  </div>
                )}
              </Fragment>
            )
          })}
          {/* 読み込んだ設定にあって、このPCでまだAPIキーを入れていないスペース */}
          {settings.waiting.filter(w => !spaces.some(s => s.origin === w.origin)).map(w => (
            <Fragment key={w.origin}>
              <div className="sp1 wait">
                <span className="av">{w.host.slice(0, 1)}</span>
                <div>
                  <b>{w.host}</b>
                  <small><span className="okd" style={{ background: 'var(--warn-ic)' }} />APIキーを入れると、読み込んだ設定どおりに表示します</small>
                </div>
                <button type="button" className="btn pri" onClick={() => setEditing(editing === w.origin ? null : w.origin)}>APIキーを入れる</button>
                <button type="button" className="btn icon" title="このスペースは使わない" onClick={() => settings.dropWaiting(w.origin)}><i className="ti ti-x" /></button>
              </div>
              {editing === w.origin && (
                <div className="spadd">
                  <SpaceForm submitLabel="接続する" fixedUrl={w.origin} onDone={() => setEditing(null)} onCancel={() => setEditing(null)} />
                </div>
              )}
            </Fragment>
          ))}
          {adding ? (
            <div className="spadd">
              <SpaceForm submitLabel="接続する" onDone={() => setAdding(false)} onCancel={() => setAdding(false)} />
            </div>
          ) : (
            <button type="button" className="addl linklike" style={{ color: 'var(--tx2)' }} onClick={() => setAdding(true)}><i className="ti ti-plus" />スペースを追加</button>
          )}
        </section>

        <section>
          <h4>カスタム属性の対応付け</h4>
          <p className="s">実績と先行課題をしまう属性です。同じ名前の属性があれば自動で選びます。</p>
          <table className="map">
            <thead>
              <tr><th>プロジェクト</th>{FIELD_SPEC.map(f => <th key={f.id}>{f.label}</th>)}</tr>
            </thead>
            <tbody>
              {projects.map(p => {
                const ld = load[p.key], s = spaces.find(x => x.host === p.host)
                const fields = ld?.fields, map = ld?.map
                return (
                  <tr key={p.key}>
                    <td><span className="dot" style={{ background: p.color }} />{p.name}</td>
                    {!fields || !map ? (
                      // 読み込み中・失敗は3列ぶんを1つにまとめる
                      <td colSpan={FIELD_SPEC.length} style={{ color: 'var(--tx3)' }}>
                        {ld?.state === 'error' ? <>読み込めませんでした<button type="button" className="linklike" style={{ marginLeft: 10 }} onClick={() => settingsChanged(p.key)}>再試行</button></> : '読み込み中…'}
                      </td>
                    ) : FIELD_SPEC.map(f => {
                      const v = map[f.id]
                      return (
                        <td key={f.id}>
                          <select className={`dd ${v === null ? 'bad' : ''}`} value={v ?? ''} aria-label={`${p.name}の${f.name}`} onChange={e => s && p.id != null && setField(s, p.key, p.id, f.id, e.target.value)}>
                            <option value="">なし</option>
                            {fields.filter(x => x.typeId === f.typeId).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
                          </select>
                        </td>
                      )
                    })}
                  </tr>
                )
              })}
            </tbody>
          </table>
          {warns.map(w => (
            <div key={w.p.key} className="warn">
              <i className="ti ti-alert-triangle" />
              <span>
                {w.text}
                {w.p.host && w.p.id != null && (
                  <button type="button" className="linklike" onClick={() => window.open(`https://${w.p.host}/EditProject.action?project.id=${w.p.id}`)}>
                    Backlogのプロジェクト設定を開く<i className="ti ti-external-link" />
                  </button>
                )}
              </span>
            </div>
          ))}
        </section>

        </>}
        {tab === 'projects' && <>
        <section>
          <h4>表示するプロジェクト</h4>
          <div className="inp pjq">
            <i className="ti ti-search" />
            <input value={pq} placeholder="プロジェクト名・キーで検索（例：基幹、刷新%2026）" aria-label="プロジェクトを検索" onChange={e => setPq(e.target.value)} />
            {pq && <i className="ti ti-x" role="button" tabIndex={0} aria-label="検索を消す" onClick={() => setPq('')} onKeyDown={e => e.key === 'Enter' && setPq('')} />}
          </div>
          <p className="s">チェックしたプロジェクトだけを読み込み、左のメニューとメンバー画面に出します（左のメニューの「＋ プロジェクトを追加」からも足せます）。多く選ぶと読み込みに時間がかかり、Backlogのアクセス制限にかかることがあります。</p>
          {spaces.map(s => {
            const all = spaceProjects[s.origin]?.list ?? []
            const hits = all.filter(p => likeMatch(`${p.name} ${p.key}`, pq))
            return (
              <Fragment key={s.origin}>
                {spaces.length > 1 && <p className="s" style={{ margin: '12px 0 6px', color: 'var(--tx)' }}>{s.host}</p>}
                <div className="pjl">
                  {hits.map(p => {
                    const shown = projects.find(x => x.host === s.host && x.id === p.id)
                    const n = users[p.key]?.length
                    return (
                      <label key={p.id} className="o">
                        <input type="checkbox" checked={!!shown} onChange={() => togglePick(s, p)} />
                        <span className={`ck ${shown ? 'on' : ''}`} />
                        <span className="dot" style={{ background: shown?.color ?? 'var(--tx3)' }} />
                        {p.name}
                        <em>{p.key}</em>
                        {n != null && <small>{n}人</small>}
                      </label>
                    )
                  })}
                  {!all.length && <div className="o" style={{ color: 'var(--tx3)' }}>参加しているプロジェクトがありません</div>}
                  {all.length > 0 && !hits.length && <div className="o" style={{ color: 'var(--tx3)' }}>「{pq.trim()}」に当たるプロジェクトはありません</div>}
                </div>
              </Fragment>
            )
          })}
        </section>

        </>}
        {tab === 'look' && <LookSection />}
        {tab === 'ai' && <AiSection />}
        {tab === 'sync' && <SyncSection />}
        <p className="ver">Backlog PM {__APP_VERSION__}　·　設定は変えるとすぐ保存されます</p>
      </div>
    </main>
  )
}

/**
 * アクセントカラーのプレビュー（ガントの一部を小さく）。アクセントで変わるもの（選択中の行・今日の線・リンク・入力中の枠・編集中のセル）と、
 * 変わらないもの（状態とバーの色・主ボタン・チェック・切り替え）を本物と同じ色で見せる
 */
function AccentPreview({ accent }: { accent: Accent }) {
  const rows: [string, string, string, number, number, boolean][] = [
    ['DB設計', '処理済み', 'var(--st-fixed)', 4, 30, false],
    ['画面設計', '処理中', 'var(--st-run)', 20, 42, true],
    ['帳票設計', '未対応', 'var(--st-open)', 44, 30, false]
  ]
  return (
    <div className="accprev" data-accent={accent} aria-hidden="true">
      <div className="pv-bar">
        <span className="pv-seg"><b className="on">ガント</b><b>大線表</b></span>
        <span className="pv-in">検索</span>
        <span className="pv-link">Backlogで開く</span>
        <span className="pv-btn">課題を追加</span>
      </div>
      <div className="pv-ms"><span style={{ color: 'var(--ms)', marginRight: 6 }}>◆</span>基本設計完了</div>
      {rows.map(([name, st, color, left, width, sel]) => (
        <div key={name} className={`pv-row ${sel ? 'sel' : ''}`}>
          <span className={`pv-ck ${sel ? 'on' : ''}`} />
          <span className="pv-nm"><span className={sel ? 'pv-ed' : ''}>{name}</span></span>
          <span className="pv-st" style={{ background: color }}>{st}</span>
          <span className="pv-tl"><i style={{ left: `${left}%`, width: `${width}%`, background: color }} /></span>
        </div>
      ))}
      <i className="pv-today" />
    </div>
  )
}

/**
 * 設定の「画面」（テーマ・明るさ・アクセントカラー・初期値に戻す）。
 * 色見本にマウスを乗せるたびに描き直すので、設定画面の全体（プロジェクトの一覧など）を描き直さないよう分けている
 */
/** AI相談（ChatGPTプラン）：接続・モデル・判断に使う稼働時間・送る内容 */
function AiSection() {
  const prefs = useAiPrefs()
  const status = useAi(s => s.status)
  const ai = typeof window !== 'undefined' ? window.bpm?.ai : undefined
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  useEffect(() => { refreshAiStatus() }, [])
  const run = async (label: string, f: () => Promise<unknown>) => {
    setBusy(label)
    setMsg(null)
    try {
      await f()
    } finally {
      setBusy(null)
      await refreshAiStatus()
    }
  }
  const planText: Record<string, string> = { ok: '使えます', unchecked: 'まだ確かめていません', no_scope: 'プランの利用が許可されていません', not_eligible: 'このアカウントでは使えません', limit: '利用の上限に達しています', unavailable: '一時的に使えません', error: '使えませんでした' }
  return (
    <section>
      <h4>AI相談（ChatGPTプラン）</h4>
      <p className="s">ガントの右の「AI」から、ふだんの言葉で相談できます。負荷・日付の計算と、Backlogへの書き込みはアプリが行い、AIは提案だけをします。変更は差分を見て承認したものだけ反映します。</p>
      {DEMO || !ai ? (
        <p className="s">デモではChatGPTにつながず、決まった応答を返します。</p>
      ) : !status?.available ? (
        <p className="s">このPCでは、ChatGPTの接続を安全に保存できないため使えません。</p>
      ) : !status.signedIn ? (
        <div className="look">
          <span className="lk">ChatGPTプランを使う</span>
          <div>
            <p className="s" style={{ margin: '0 0 6px' }}>このアプリでのAIへの相談に、ChatGPTプランに含まれる利用枠を使います。</p>
            <button type="button" className="btn chatgpt" disabled={!!busy} onClick={() => run('in', async () => { const r = await ai.signIn(); if (!r.ok) setMsg(r.message) })}>
              <i className="ti ti-brand-openai" /> {busy === 'in' ? 'ブラウザでサインインしてください…' : 'ChatGPTで続ける'}
            </button>
            {busy === 'in' && <button type="button" className="linklike" style={{ marginLeft: 10 }} onClick={() => ai.cancelSignIn()}>やめる</button>}
          </div>
        </div>
      ) : (
        <>
          <div className="look">
            <span className="lk">アカウント</span>
            <span>{status.email ?? status.name ?? '（不明）'}</span>
            <button type="button" className="linklike" style={{ marginLeft: 12 }} disabled={!!busy} onClick={() => confirm('ChatGPTからサインアウトしますか？（このPCのトークンを失効させて消します）') && run('out', () => ai.signOut())}>サインアウト</button>
          </div>
          <div className="look">
            <span className="lk">プランでの利用</span>
            <span>{planText[status.plan]}{status.checkedAt ? `（${new Date(status.checkedAt).toLocaleString('ja-JP')} に確かめました）` : ''}</span>
            <button type="button" className="linklike" style={{ marginLeft: 12 }} disabled={!!busy} onClick={() => run('check', () => ai.check())}>{busy === 'check' ? '確かめています…' : 'もう一度確かめる'}</button>
            <button type="button" className="linklike" style={{ marginLeft: 12 }} onClick={() => ai.openUsage()}>利用状況を管理<i className="ti ti-external-link" /></button>
          </div>
          {status.planMessage && <p className="s">{status.planMessage}</p>}
          {status.models.length > 0 && (
            <div className="look">
              <span className="lk">モデル</span>
              <select className="dd" value={status.model ?? ''} onChange={e => run('model', () => ai.setModel(e.target.value))}>
                {status.models.map(m => <option key={m.slug} value={m.slug}>{m.name}</option>)}
              </select>
            </div>
          )}
        </>
      )}
      {msg && <p className="s" style={{ color: 'var(--err)' }}>{msg}</p>}
      <CapacitySection />
      <div className="look">
        <span className="lk">AIに送る内容</span>
        <label><input type="checkbox" checked={prefs.sendSummary} onChange={e => prefs.setSendSummary(e.target.checked)} /> 課題の件名も送る</label>
        <span className="s" style={{ marginLeft: 8 }}>外すと課題キー・担当・日付・工数だけを送ります。APIキー・課題の詳細説明・コメントはいつも送りません</span>
      </div>
    </section>
  )
}

/** 週の稼働時間（共通＋メンバー別）。メンバー画面の負荷段階と AI 相談の両方で使う */
function CapacitySection() {
  const prefs = useAiPrefs()
  const meta = useData(s => s.meta)
  const [capText, setCapText] = useState<string | null>(null)
  const [pickName, setPickName] = useState('')
  const [pickHours, setPickHours] = useState('20')
  const allMembers = [...new Set(Object.values(meta).flatMap(m => m.users.map(u => u.name)))].sort((a, b) => a.localeCompare(b, 'ja'))
  const entries = Object.entries(prefs.memberCapacity ?? {})
  const avail = allMembers.filter(n => !(n in (prefs.memberCapacity ?? {})))
  const addMemberCap = () => {
    const h = Number(pickHours)
    if (!pickName || !Number.isFinite(h) || h <= 0) return
    prefs.setMemberCapacity(pickName, h)
    setPickName('')
  }
  return (
    <>
      <div className="look">
        <span className="lk">週の稼働時間</span>
        <div>
          <input className="dd" style={{ width: 80 }} type="number" min={1} max={168} placeholder="未設定"
            value={capText ?? (prefs.capacity ?? '')}
            onChange={e => {
              setCapText(e.target.value)
              if (e.target.value === '') prefs.setCapacity(null)
              else { const n = Number(e.target.value); if (Number.isFinite(n) && n > 0) prefs.setCapacity(n) }
            }}
            onBlur={() => setCapText(null)} />
          <span className="s" style={{ marginLeft: 8 }}>1人あたり（時間）。メンバー画面の負荷段階と AI 相談の余裕計算に使います（未設定のとき AI は余裕を「不明」とします）</span>
        </div>
      </div>
      <div className="look">
        <span className="lk">メンバー別稼働</span>
        <div>
          <p className="s" style={{ margin: '0 0 6px' }}>兼務や時短などで週の稼働時間が異なるメンバーだけ個別に設定できます。</p>
          {entries.map(([name, h]) => (
            <div key={name} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
              <span style={{ minWidth: 120, fontSize: 12 }}>{name}</span>
              <input className="dd" style={{ width: 72, minWidth: 0 }} type="number" min={1} max={168} value={h}
                onChange={e => { const n = Number(e.target.value); if (Number.isFinite(n) && n > 0) prefs.setMemberCapacity(name, n) }} />
              <span className="s">時間/週</span>
              <button type="button" className="btn" onClick={() => prefs.setMemberCapacity(name, null)} title="個別設定を外す"><i className="ti ti-x" /></button>
            </div>
          ))}
          {avail.length > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 }}>
              <select className="dd" value={pickName} onChange={e => setPickName(e.target.value)}>
                <option value="">メンバーを選ぶ…</option>
                {avail.map(n => <option key={n} value={n}>{n}</option>)}
              </select>
              <input className="dd" style={{ width: 72, minWidth: 0 }} type="number" min={1} max={168} value={pickHours} onChange={e => setPickHours(e.target.value)} />
              <span className="s">h/週</span>
              <button type="button" className="btn" disabled={!pickName} onClick={addMemberCap}><i className="ti ti-plus" />追加</button>
            </div>
          )}
        </div>
      </div>
    </>
  )
}

function LookSection() {
  const ui = useUi()
  const [peek, setPeek] = useState<Accent | null>(null)
  const [weeksText, setWeeksText] = useState<string | null>(null)
  const [stallText, setStallText] = useState<string | null>(null)
  // 表示の設定を初期値に戻す（確かめてから）
  const resetDisplay = () => {
    if (!confirm('表示の設定を初期値に戻しますか？\n\nテーマ・明るさ・アクセントカラー・列・見込み・条件・まとめ方・幅などが初期値に戻ります。\n左メニューのプロジェクト・区切り・人・保存した表示、スペースとAPIキーはそのままです。')) return
    ui.resetDisplay()
  }
  return (
    <section>
      <h4>画面</h4>
      <p className="s">このパソコンだけの設定です。状態の色はBacklogに合わせたまま変わりません。出力（PDF・画像など）はいつも標準の色で作ります。</p>
      <div className="look">
        <span className="lk">テーマ</span>
        {/* 選ぶとすぐ画面全体に当たる（それがプレビュー）。見本の色はテーマごとに固定 */}
        <div className="looks" role="radiogroup" aria-label="テーマ">
          {LOOKS.map(l => (
            <button key={l.id} type="button" role="radio" aria-checked={ui.look === l.id} className={`lkc ${ui.look === l.id ? 'on' : ''}`} onClick={() => ui.setLook(l.id)}>
              <span className={`lsw lsw-${l.id}`} aria-hidden="true"><i /><i /><i /></span>
              <b>{l.label}</b>
              <span className="s">{l.note}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="look">
        <span className="lk">明るさ</span>
        <Seg items={[['light', '明るい'], ['dark', '暗い']]} value={ui.theme} onChange={t => t !== ui.theme && ui.toggleTheme()} />
      </div>
      {ui.look === 'std' ? <>
      <div className="look">
        <span className="lk">アクセントカラー</span>
        {/* 見本の間のすき間でプレビューが選んだ色へ戻ってちらつかないよう、戻すのは見本の並び全体から出たときだけ */}
        <div className="accs" role="radiogroup" aria-label="アクセントカラー" onMouseLeave={() => setPeek(null)}
          onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setPeek(null) }}>
          {ACCENTS.map(a => (
            <button key={a.id} type="button" role="radio" aria-checked={ui.accent === a.id} className={`acc ${ui.accent === a.id ? 'on' : ''}`} onClick={() => ui.setAccent(a.id)}
              onMouseEnter={() => setPeek(a.id)} onFocus={() => setPeek(a.id)}>
              <i data-accent={a.id} />{a.label}
            </button>
          ))}
        </div>
      </div>
      {/* プレビュー：色見本にマウスを乗せるとその色、離すと選んでいる色。明るさは今の表示 */}
      <div className="look">
        <span className="lk" />
        <AccentPreview accent={peek ?? ui.accent} />
      </div>
      </> : (
        <div className="look">
          <span className="lk">アクセントカラー</span>
          <span className="s">テーマの色を使います（標準のテーマで選べます）</span>
        </div>
      )}
      <div className="look">
        <span className="lk">近いマイルストーン</span>
        <div>
          <span style={{ whiteSpace: 'nowrap' }}>期日が今日から
            <input className="dd" style={{ width: 64, minWidth: 0, margin: '0 6px' }} type="number" min={1} max={52} aria-label="週" value={weeksText ?? ui.nearWeeks}
              onChange={e => { setWeeksText(e.target.value); if (e.target.value !== '') ui.setNearWeeks(Number(e.target.value)) }}
              onBlur={() => setWeeksText(null)} />
            週以内</span>
          <p className="s" style={{ margin: '4px 0 0' }}>この範囲のマイルストーンの課題に予定（開始日・期限日）や担当者がなければ、ガント・大線表に出します。先のマイルストーンは出しません（課題だけ先に起こして予定を未定にしておくのはよくあるため）</p>
        </div>
      </div>
      <div className="look">
        <span className="lk">滞留の基準</span>
        <div>
          <span style={{ whiteSpace: 'nowrap' }}>期限の翌日から
            <input className="dd" style={{ width: 64, minWidth: 0, margin: '0 6px' }} type="number" min={1} max={30} aria-label="営業日" value={stallText ?? ui.stallDays}
              onChange={e => { setStallText(e.target.value); if (e.target.value !== '') ui.setStallDays(Number(e.target.value)) }}
              onBlur={() => setStallText(null)} />
            営業日以上</span>
          <p className="s" style={{ margin: '4px 0 0' }}>処理済み・完了になっていない課題がこの営業日数を過ぎると、左メニューでプロジェクト名を赤くします</p>
        </div>
      </div>
      <div className="look">
        <span className="lk">先行・後続の連動</span>
        <div>
          <Seg items={[['all', 'すべて連動'], ['push', '衝突のみ押し出し']] as ['all' | 'push', string][]} value={ui.cascadeMode} onChange={m => ui.setCascadeMode(m)} />
          <p className="s" style={{ margin: '4px 0 0' }}>先行課題を動かしたときの後続課題の動き方です。「衝突のみ押し出し」は余裕がある後続は動かさず、重なる後続だけ玉突きで後ろへずらします</p>
        </div>
      </div>
      <div className="look">
        <span className="lk">初期値に戻す</span>
        <button type="button" className="btn" onClick={resetDisplay}><i className="ti ti-restore" />表示の設定を初期値に戻す</button>
      </div>
      <p className="s" style={{ margin: '6px 0 0' }}>テーマ・明るさ・アクセントカラー・列・見込み・条件・まとめ方・幅などを初期値に戻します。左メニューのプロジェクト・区切り・人・保存した表示、スペースとAPIキーはそのままです。</p>
    </section>
  )
}
