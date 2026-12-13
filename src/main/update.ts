// アプリの更新（メインプロセス側）：GitHubのリリースに新しい版があるか確かめ、頼まれたら入れ替える
// 2段階：prepareUpdate＝取ってきて確かめる（この間も使える）／applyUpdate＝終了して入れ替え、起動し直す
//   画面は、Backlogへの保存が終わってから applyUpdate を呼ぶ（保存の途中で終了しないように）
// Mac  ：リリースの zip をアプリと同じフォルダの隠しフォルダに展開して確かめ、終了後に Backlog PM.app を入れ替えて起動し直す
//        （コード署名がないので標準の自動更新は使えない。入れ替えに失敗したら元のアプリに戻し、次の起動で知らせる）
// Win  ：インストーラー版で動いているときだけ、リリースのインストーラー（setup.exe）を黙って動かす
// 取ってくるのはこのリポジトリのリリースの添付ファイルだけ。大きさ（とGitHubの記載があればSHA-256）が違えば使わない
import { app, net } from 'electron'
import { spawn, execFile, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createWriteStream, existsSync, rmSync, accessSync, constants } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import type { UpdateInfo } from '../shared/bridge'

const REPO = 'blktama/backlog-pm'
const DOWNLOAD_PREFIX = `https://github.com/${REPO}/releases/download/`
const BUNDLE_ID = 'jp.local.backlog-pm'
/** 何も届かないまま待つ長さ（止まったダウンロードを諦める） */
const IDLE_MS = 60_000

interface Asset { name: string; size: number; browser_download_url: string; digest?: string | null }
interface Release { tag_name: string; body?: string; html_url: string; draft?: boolean; prerelease?: boolean; assets: Asset[] }

/** 見つけた新しい版と、このPCで使う添付ファイル */
let found: { info: UpdateInfo; asset: Asset | null } | null = null
/** 取ってきて確かめた、入れ替えの材料 */
let ready: { version: string; dir: string; file: string; next?: string } | null = null
let busy = false
/** 取ってきている途中・展開している途中の作業フォルダ（途中で終了しても消すため） */
const work = new Set<string>()
/** 作業フォルダを消して、追跡からも外す */
function drop(dir: string): void {
  rmSync(dir, { recursive: true, force: true })
  work.delete(dir)
}
/** 入れ替えを始めた（材料は入れ替えのスクリプトが片付ける） */
let applied = false

/** 'v0.5.0' / '0.5.0' を数の並びに。読めなければ null */
function parse(v: string): number[] | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v.trim())
  return m ? m.slice(1).map(Number) : null
}
/** a が b より新しいか */
export function newer(a: string, b: string): boolean {
  const x = parse(a), y = parse(b)
  if (!x || !y) return false
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]
  return false
}

/** このPCで使う添付ファイルの名前 */
function assetName(v: string): string | null {
  if (process.platform === 'darwin') return `BacklogPM-${v}-mac-${process.arch === 'arm64' ? 'arm64' : 'x64'}.zip`
  if (process.platform === 'win32') return `BacklogPM-${v}-win-x64-setup.exe`
  return null
}

/** 動いているアプリ（Mac）：…/Backlog PM.app */
const macApp = () => resolve(process.execPath, '../../..')
/** 前回の入れ替えに失敗した印（入れ替えのスクリプトが置く） */
const failMark = () => join(app.getPath('userData'), 'update-failed')

/** その場で入れ替えられるか（できなければリリースのページを開いてもらう） */
function canReplace(): boolean {
  if (!app.isPackaged) return false
  // Windows：インストーラーで入れたもの（隣にアンインストーラーがある）だけ。zipを展開して使っているときは別の場所に入ってしまうので、ページを開く
  if (process.platform === 'win32') return existsSync(join(dirname(process.execPath), 'Uninstall Backlog PM.exe'))
  if (process.platform !== 'darwin') return false
  const a = macApp()
  // ダウンロードしたまま開いた（隔離された場所で動いている）ときは入れ替えられない
  if (!a.endsWith('.app') || a.includes('/AppTranslocation/')) return false
  try {
    // 入れ替えは同じフォルダの中での名前の付け替えなので、フォルダに書ければよい
    accessSync(dirname(a), constants.W_OK)
    return true
  } catch {
    return false
  }
}

/** 新しい版があるか（なければ null）。通信できないときも null（起動を邪魔しない） */
export async function checkUpdate(): Promise<UpdateInfo | null> {
  // 前回の入れ替えに失敗していたら、それを知らせて手で入れてもらう
  const failed = existsSync(failMark())
  if (failed) rmSync(failMark(), { force: true })
  try {
    const res = await net.fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'BacklogPM' } })
    if (!res.ok) return null
    const r = (await res.json()) as Release
    const v = r.tag_name.replace(/^v/, '')
    if (r.draft || r.prerelease || !newer(v, app.getVersion())) return null
    const name = assetName(v)
    const asset = r.assets.find(a => a.name === name && a.browser_download_url.startsWith(DOWNLOAD_PREFIX)) ?? null
    const info: UpdateInfo = { version: v, current: app.getVersion(), notes: (r.body ?? '').slice(0, 4000), url: r.html_url, canInstall: !failed && !!asset && canReplace(), failed }
    found = { info, asset }
    return info
  } catch {
    return null
  }
}

/** 添付ファイルを取ってくる。途中の割合を onProgress（0〜1）で知らせる。止まったら諦める */
async function download(asset: Asset, dir: string, onProgress: (p: number) => void): Promise<string> {
  const ac = new AbortController()
  let idle = setTimeout(() => ac.abort(), IDLE_MS)
  const poke = () => { clearTimeout(idle); idle = setTimeout(() => ac.abort(), IDLE_MS) }
  const file = join(dir, asset.name)
  const hash = createHash('sha256')
  let got = 0
  try {
    const res = await net.fetch(asset.browser_download_url, { signal: ac.signal })
    if (!res.ok || !res.body) throw new Error(`ダウンロードできませんでした（${res.status}）`)
    const count = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        poke()
        got += chunk.length
        hash.update(chunk)
        // 大きさが 0 と書かれていても NaN にしない
        onProgress(asset.size > 0 ? Math.min(got / asset.size, 1) : 0)
        cb(null, chunk)
      }
    })
    await pipeline(Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]), count, createWriteStream(file))
  } catch (e) {
    if (ac.signal.aborted) throw new Error('ダウンロードが止まりました。通信を確かめて、もう一度お試しください')
    throw e
  } finally {
    clearTimeout(idle)
  }
  if (got !== asset.size) throw new Error('ダウンロードしたファイルの大きさが違います。もう一度お試しください')
  const want = asset.digest?.startsWith('sha256:') ? asset.digest.slice(7).toLowerCase() : null
  if (want && hash.digest('hex') !== want) throw new Error('ダウンロードしたファイルが壊れています。もう一度お試しください')
  return file
}

const run = promisify(execFile)

/** Mac：アプリと同じフォルダの隠しフォルダに展開し、版・アプリのID・署名を確かめる。入れ替えに使うアプリを返す */
async function unpackMac(zip: string, version: string): Promise<{ dir: string; next: string }> {
  const cur = macApp()
  // 同じボリュームに置く（入れ替えを名前の付け替えだけにして、途中で壊れたアプリが残らないように）
  const dir = await mkdtemp(join(dirname(cur), '.backlogpm-update-'))
  work.add(dir)
  // どこで失敗しても（ditto・plutil を含む）、作った隠しフォルダは消してから知らせる
  try {
    await run('/usr/bin/ditto', ['-x', '-k', zip, dir])
    const next = join(dir, 'Backlog PM.app')
    const plist = join(next, 'Contents', 'Info.plist')
    const read = async (key: string) => (await run('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', plist])).stdout.trim()
    if (!existsSync(plist) || (await read('CFBundleShortVersionString')) !== version || (await read('CFBundleIdentifier')) !== BUNDLE_ID) {
      throw new Error('取ってきたアプリの中身が想定と違います')
    }
    await run('/usr/bin/codesign', ['--verify', '--deep', next]).catch(() => { throw new Error('取ってきたアプリの署名を確かめられませんでした') })
    // ダウンロードの印が付いていれば外す（初回起動の確認を出さない）
    await run('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', next]).catch(() => {})
    return { dir, next }
  } catch (e) {
    drop(dir)
    throw e
  }
}

/** 新しい版を取ってきて確かめる（入れ替えはまだ）。この間もアプリは使える */
export async function prepareUpdate(onProgress: (p: number) => void): Promise<{ ok: true } | { ok: false; message: string }> {
  const f = found
  if (!f?.asset || !f.info.canInstall) return { ok: false, message: 'このPCでは自動で入れ替えられません。リリースのページから入れてください' }
  if (busy || applied) return { ok: false, message: '更新を進めています' }
  // 同じ版の材料がもうあれば、取り直さない
  if (ready?.version === f.info.version) return { ok: true }
  busy = true
  let dir: string | null = null
  try {
    dir = await mkdtemp(join(tmpdir(), 'backlogpm-update-'))
    work.add(dir)
    const file = await download(f.asset, dir, onProgress)
    // 前に取ってきた別の版の材料は片付ける
    if (ready) rmSync(ready.dir, { recursive: true, force: true })
    ready = null
    if (process.platform === 'darwin') {
      const m = await unpackMac(file, f.info.version)
      drop(dir)
      work.delete(m.dir)
      ready = { version: f.info.version, dir: m.dir, file, next: m.next }
    } else {
      work.delete(dir)
      ready = { version: f.info.version, dir, file }
    }
    return { ok: true }
  } catch (e) {
    if (dir) drop(dir)
    return { ok: false, message: e instanceof Error ? e.message : String(e) }
  } finally {
    busy = false
  }
}

/** 子プロセスが始まったのを確かめる（始められなければ例外） */
function started(c: ChildProcess): Promise<void> {
  return new Promise((ok, ng) => {
    c.once('spawn', () => { c.unref(); ok() })
    c.once('error', ng)
  })
}

/** 確かめた新しい版に入れ替える：アプリを終了し、入れ替えたあと起動し直す */
export async function applyUpdate(): Promise<{ ok: true } | { ok: false; message: string }> {
  const r = ready
  if (!r) return { ok: false, message: '先に新しい版を取ってきてください' }
  // 二重に始めない（始められなかったときは applied を戻して、もう一度試せるようにする）
  if (applied) return { ok: false, message: '更新を始めています' }
  if (busy) return { ok: false, message: '更新を進めています' }
  applied = true
  try {
    if (process.platform === 'darwin') {
      const cur = macApp()
      const old = join(dirname(cur), `.backlogpm-old-${Date.now()}.app`)
      // このアプリが終わるのを待ってから（最大2分）入れ替える。失敗したら元に戻し、印を置いて、元のアプリを起動する
      // 2分たっても終わっていなければ入れ替えない（動いているアプリを動かさない）。印を置いて材料を片付けるだけ
      const script = [
        'n=0; while kill -0 "$1" 2>/dev/null && [ $n -lt 600 ]; do sleep 0.2; n=$((n+1)); done',
        'if kill -0 "$1" 2>/dev/null; then touch "$6"; rm -rf "$5"; exit 1; fi',
        'if mv "$2" "$3" && mv "$4" "$2"; then rm -rf "$3"',
        'else if [ -d "$3" ]; then rm -rf "$2"; mv "$3" "$2"; fi; touch "$6"; fi',
        'rm -rf "$5"',
        'open "$2"'
      ].join('\n')
      await started(spawn('/bin/sh', ['-c', script, 'sh', String(process.pid), cur, old, r.next!, r.dir, failMark()], { detached: true, stdio: 'ignore' }))
    } else {
      // 入れ終わるとインストーラーが起動する（--force-run）
      await started(spawn(r.file, ['--updated', '/S', '--force-run'], { detached: true, stdio: 'ignore' }))
    }
  } catch (e) {
    applied = false
    return { ok: false, message: `更新を始められませんでした（${e instanceof Error ? e.message : String(e)}）` }
  }
  // 入れ替えは終了を待って始まる
  setTimeout(() => app.quit(), 300)
  return { ok: true }
}

/** 取ってきたが入れ替えなかった材料と、途中の作業フォルダを片付ける（終了するとき。Macはアプリの隣の隠しフォルダが残らないように） */
export function cleanupUpdate(): void {
  for (const d of [...work]) drop(d)
  if (ready && !applied) rmSync(ready.dir, { recursive: true, force: true })
}
