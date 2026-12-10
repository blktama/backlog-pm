// 画面モックアップの描画（静的な見た目確認用。データはすべて架空）
const TODAY = '2026-12-05'
const HOLIDAYS = ['2027-01-01', '2027-01-11']
const D = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 864e5
const fmt = n => { const d = new Date(n * 864e5); return `${d.getUTCMonth() + 1}/${String(d.getUTCDate()).padStart(2, '0')}` }
const dow = n => new Date(n * 864e5).getUTCDay()
// 状態の色（背景・文字）。Backlog側の状態色に合わせる想定
const STATUS = { 未対応: ['#FCE8E7', '#B23A36'], 処理中: ['#E4EEFD', '#2B5FB8'], 処理済み: ['#FDF1DC', '#94600F'], 完了: ['#E3F4EA', '#21794D'] }
const $main = document.getElementById('main')
const NAME = { 佐: '佐藤', 田: '田中', 鈴: '鈴木', 高: '高橋' }

// 営業日差（a→b、土日祝を除く）
function bizDiff(a, b) {
  const s = Math.sign(b - a); let n = 0
  for (let d = a; d !== b; d += s) { const x = d + s; if (dow(x) % 6 && !HOLIDAYS.includes(fmt2(x))) n += s }
  return n
}
function fmt2(n) { return new Date(n * 864e5).toISOString().slice(0, 10) }

// 時間軸の背景（週末・祝日・今日線）と2段ヘッダ
function timeAxis(origin, days, ppd, unit, today = TODAY) {
  let bg = '', hd = ''
  for (let i = 0; i < days; i++) {
    const n = origin + i
    if (HOLIDAYS.includes(fmt2(n)) && ppd >= 6) bg += `<div class="holcol" style="left:${i * ppd}px;width:${ppd}px"></div>`
    else if (dow(n) % 6 === 0 && ppd >= 4) bg += `<div class="wkcol" style="left:${i * ppd}px;width:${ppd}px"></div>`
    const d = new Date(n * 864e5)
    if (d.getUTCDate() === 1 || (i === 0 && d.getUTCDate() < 20)) hd += `<div class="thd" style="left:${i * ppd + 6}px;top:8px;color:var(--tx2);font-weight:500">${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月</div>`
    if (unit === 'week' && dow(n) === 1) hd += `<div class="thd" style="left:${i * ppd + 3}px;top:26px">${fmt(n)}</div><div style="position:absolute;left:${i * ppd}px;top:24px;bottom:0;border-left:1px solid var(--line)"></div>`
    if (unit === 'month' && d.getUTCDate() === 1) hd += `<div style="position:absolute;left:${i * ppd}px;top:0;bottom:0;border-left:1px solid var(--line)"></div>`
  }
  const t = D(today) - origin
  hd += `<div class="today head" style="left:${(D(today) - origin) * ppd + ppd / 2}px"></div>`
  return { bg, hd, today: `<div class="today" style="left:${t * ppd + ppd / 2}px"></div>` }
}

function topbar(title, sub, extra) {
  return `<div class="top"><div class="crumb">${title} <span>/ ${sub}</span></div><div class="sp"></div>${extra}</div>`
}

// ───────── ガント ─────────
const EXTRA = { 'KAN-10': ['タスク', '画面', '中'], 'KAN-11': ['タスク', '画面', '中'], 'KAN-12': ['タスク', '画面', '高'], 'KAN-13': ['タスク', '帳票', '低'], 'KAN-14': ['タスク', 'DB', '高'], 'KAN-20': ['タスク', 'API', '中'], 'KAN-21': ['タスク', 'API', '高'], 'KAN-22': ['タスク', 'API', '中'], 'KAN-23': ['要望', 'API', '中'], 'KAN-24': ['タスク', 'テスト', '中'], 'KAN-30': ['タスク', '画面', '中'], 'KAN-31': ['タスク', 'バッチ', '中'] }
const PRIO = { 高: 'color:var(--tx);font-weight:600', 中: 'color:var(--tx2)', 低: 'color:var(--tx3)' }
const ROWS = [
  { g: 'ms', name: '基本設計完了', due: '2026-12-11' },
  { key: 'KAN-10', eh: '40', ah: '18.5', name: '画面設計', who: '佐', st: '処理中', ps: '2026-11-30', pe: '2026-12-11', as: '2026-12-01', parent: true },
  { key: 'KAN-11', eh: '12', ah: '16', name: '一覧画面設計', who: '佐', st: '完了', ps: '2026-11-30', pe: '2026-12-02', as: '2026-12-01', ae: '2026-12-04', c: 1 },
  { key: 'KAN-12', eh: '16', ah: '6.5', name: '詳細画面設計', who: '田', st: '処理中', ps: '2026-12-02', pe: '2026-12-08', as: '2026-12-03', c: 1 },
  { key: 'KAN-13', eh: '16', ah: '', name: '帳票設計', who: '鈴', st: '未対応', ps: '2026-12-03', pe: '2026-12-10', c: 1, edit: true },
  { key: 'KAN-14', eh: '16', ah: '15', name: 'DB設計', who: '高', st: '処理済み', ps: '2026-11-30', pe: '2026-12-04', as: '2026-11-30', ae: '2026-12-04' },
  { g: 'ms', name: '詳細設計完了', due: '2026-12-25' },
  { key: 'KAN-20', eh: '56', ah: '', name: 'API設計', who: '田', st: '未対応', ps: '2026-12-09', pe: '2026-12-25', parent: true },
  { key: 'KAN-21', eh: '16', ah: '', name: '認証API設計', who: '田', st: '未対応', ps: '2026-12-09', pe: '2026-12-15', c: 1, pre: 'KAN-12' },
  { key: 'KAN-22', eh: '20', ah: '', name: '受注API設計', who: '高', st: '未対応', ps: '2026-12-14', pe: '2026-12-21', c: 1, sel: true },
  { key: 'KAN-23', eh: '20', ah: '', name: '在庫API設計', who: '鈴', st: '未対応', ps: '2026-12-17', pe: '2026-12-25', c: 1, sel: true },
  { key: 'KAN-24', eh: '24', ah: '', name: '結合テスト計画', who: '佐', st: '未対応', ps: '2026-12-21', pe: '2027-01-08', sel: true },
  { g: 'ms', name: '実装完了', due: '2027-01-22' },
  { key: 'KAN-30', eh: '80', ah: '', name: '画面実装', who: '佐', st: '未対応', ps: '2027-01-06', pe: '2027-01-22', parent: true, closed: 4 },
  { key: 'KAN-31', eh: '32', ah: '', name: 'バッチ実装', who: '高', st: '未対応', ps: '2027-01-12', pe: '2027-01-22' },
]
// 既定の列（開始・終了・差異はバーで分かるので既定では出さない。列メニューで追加可）
let COLS = [['', 32], ['キー', 66], ['件名', 220], ['担当', 52], ['状態', 78], ['工数h', 56, 1]]

// 予定（上段）と実績（下段）を1セルに2行で表示。バーの上下2段と揃える
const two = (p, a, bad) => `<span class="two"><span>${p}</span><span class="${bad ? 'bad' : ''}">${a || '&nbsp;'}</span></span>`

function gantt({ dialog, cols, wide, fold, allcols, nav, state } = {}) {
  // 列を全部出した例（区切り3で追加）
  if (allcols) COLS = [...COLS, ['開始', 58, 1], ['終了', 58, 1], ['差異', 56, 1], ['マイルストーン', 104], ['種別', 58], ['カテゴリー', 68], ['優先度', 56]]
  const clean = allcols || nav || state
  // 表をたたむと「チェック・キー・件名」だけ残す
  if (fold) COLS = COLS.slice(0, 3)
  const origin = D('2026-11-30'), ppd = 12, days = fold ? 98 : wide ? 84 : 71, RH = 32, GH = 30
  const ax = timeAxis(origin, days, ppd, 'week')
  const x = s => (D(s) - origin) * ppd
  const tw = days * ppd
  const msLines = ROWS.filter(r => r.g).map(r => `<div class="msline" style="left:${x(r.due) + ppd / 2}px"></div>`).join('')
  ax.bg += msLines
  let y = 0, rows = '', pos = {}, msName = ''
  for (const r of ROWS) {
    if (r.g) {
      msName = r.name
      rows += `<div class="rw grp"><div class="cols">${cell('<i class="ti ti-chevron-down" style="color:var(--tx3)"></i>', 0)}<div class="c name" style="width:${COLS.slice(1).reduce((a, c) => a + c[1], 0)}px"><span style="color:var(--ms)">◆</span>&nbsp; ${r.name}<span style="color:var(--tx3);font-weight:400">&nbsp; 期日 ${fmt(D(r.due))}</span></div></div>
      <div class="tl" style="width:${tw}px">${ax.bg}<div class="dia" style="left:${x(r.due) + 1}px"></div>${ax.today}</div></div>`
      y += GH; continue
    }
    const late = r.ae && D(r.ae) > D(r.pe)
    const d = r.ae ? bizDiff(D(r.pe), D(r.ae)) : (!r.as && D(TODAY) > D(r.ps) ? null : 0)
    const diffTxt = r.ae ? (d > 0 ? `+${d}日` : d < 0 ? `${d}日` : '±0') : (!r.as && D(TODAY) > D(r.ps) ? '<span style="color:var(--tx3)">未着手</span>' : '')
    const name = `${r.c ? '<span style="display:inline-block;width:16px"></span>' : ''}${r.parent ? `<i class="ti ti-chevron-${r.closed ? 'right' : 'down'}" style="color:var(--tx3);margin-right:3px"></i>` : ''}${r.name}${r.closed ? `<span style="color:var(--tx3)"> · 子${r.closed}件</span>` : ''}`
    const vals = [`<span class="ck"></span>`, `<span class="key">${r.key}</span>`, name,
      `<span class="nm">${NAME[r.who]}</span>`, `<span class="st" style="background:${STATUS[r.st][0]};color:${STATUS[r.st][1]}">${r.st}</span>`,
      two((r.parent ? 'Σ' : '') + r.eh, r.ah, r.ah && +r.ah > +r.eh),
      // 開始・終了：上段＝予定、下段＝実績（工数と同じ2行）。実績が予定より遅ければ赤
      two(fmt(D(r.ps)), r.as ? fmt(D(r.as)) : '', r.as && D(r.as) > D(r.ps)),
      two(fmt(D(r.pe)), r.ae ? fmt(D(r.ae)) : '', late),
      // 差異：終了の差（営業日）。遅れは赤、未着手は灰色
      d > 0 && r.ae ? `<span style="color:var(--late)">${diffTxt}</span>` : diffTxt,
      `<span style="color:var(--tx2)">${msName}</span>`,
      `<span style="color:var(--tx2)">${EXTRA[r.key][0]}</span>`,
      `<span style="color:var(--tx2)">${EXTRA[r.key][1]}</span>`,
      `<span style="${PRIO[EXTRA[r.key][2]]}">${EXTRA[r.key][2]}</span>`,
    ]
    let bars = `<div class="b p ${r.parent ? 'par' : ''} ${!r.as && !r.parent && D(TODAY) > D(r.ps) ? '' : ''}" style="left:${x(r.ps)}px;width:${(D(r.pe) - D(r.ps) + 1) * ppd}px"></div>`
    if (r.as) {
      const end = r.ae ? D(r.ae) : D(TODAY)
      bars += `<div class="b a ${late ? 'late' : ''} ${r.ae ? '' : 'run'}" style="left:${x(r.as)}px;width:${(end - D(r.as) + 1) * ppd}px"></div>`
    }
    pos[r.key] = { y, ps: x(r.ps), pe: x(r.pe) + ppd }
    rows += `<div class="rw ${r.sel ? 'sel' : ''}"><div class="cols">${vals.slice(0, COLS.length).map((v, i) => cell(v, i, r.edit && i === 3 && !state)).join('')}</div>
      <div class="tl" style="width:${tw}px">${ax.bg}${bars}${ax.today}</div></div>`
    y += RH
  }
  // 先行→後続の矢印（KAN-12 → KAN-21）
  const tblW = COLS.reduce((a, c) => a + c[1], 0)
  const a = pos['KAN-12'], b = pos['KAN-21']
  const ax1 = tblW + a.pe, ay1 = a.y + 10, bx = tblW + b.ps, by = b.y + 10
  const dep = `<svg class="dep" width="10" height="10" style="top:44px"><defs><marker id="ah" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto"><path d="M0,0 L7,3.5 L0,7 z" fill="#8A97AD"/></marker></defs>
    <path d="M${ax1} ${ay1} h6 V${by - 16} H${bx - 8} V${by} H${bx - 2}" fill="none" stroke="#8A97AD" stroke-width="1.3" marker-end="url(#ah)"/></svg>`
  const hdCols = COLS.map((c, i) => `<div class="c" style="width:${c[1]}px">${i === 0 ? `<i class="ti ti-columns-3 colbtn ${cols ? 'on' : ''}"></i>` : c[0]}</div>`).join('') + `<div class="fold"><i class="ti ti-chevron-${fold ? 'right' : 'left'}"></i></div>`
  const extra = `
    <div class="seg"><b>日</b><b class="on">週</b><b>月</b><b>四半期</b></div>
    <div class="seg"><b class="on">2段</b><b>重ね</b></div>
    <div class="field"><i class="ti ti-calendar"></i>起点 <b>2026/11/30</b></div>
    <span class="btn"><i class="ti ti-arrow-back-up"></i>起点へ</span>${nav ? `
    <span class="btn"><i class="ti ti-focus-2"></i>今日へ</span>
    <span class="btn" id="rangebtn" style="background:var(--hover)">範囲<i class="ti ti-chevron-down"></i></span>` : ''}
    <span class="btn icon"><i class="ti ti-refresh"></i></span>
    <span class="btn"><i class="ti ti-download"></i>出力</span>
    <span class="btn pri"><i class="ti ti-plus"></i>課題を追加</span>`
  // ミニマップ（全期間：2026/10〜2027/9）
  const mo = D('2026-10-01'), mw = (wide ? 1544 : 1392) - 36, mppd = mw / 365
  let mini = ''
  const mm = [['2026-10-05', '2026-11-27', 2], ['2026-11-30', '2026-12-25', 8], ['2026-12-21', '2027-01-22', 14], ['2027-01-18', '2027-03-31', 8], ['2027-03-15', '2027-06-30', 14], ['2027-04-01', '2027-06-25', 2]]
  for (const [s, e, t] of mm) mini += `<div class="m" style="left:${(D(s) - mo) * mppd}px;width:${(D(e) - D(s)) * mppd}px;top:${t}px"></div>`
  for (let m = 0; m < 12; m++) { const n = D(`${m < 3 ? 2026 : 2027}-${String((m + 9) % 12 + 1).padStart(2, '0')}-01`); mini += `<div class="lbl" style="left:${(n - mo) * mppd + 3}px">${(m + 9) % 12 + 1}月</div>` }
  mini += `<div class="win" style="left:${(D('2026-11-30') - mo) * mppd}px;width:${days * mppd}px"></div>`
  mini += `<div style="position:absolute;top:0;bottom:0;left:${(D(TODAY) - mo) * mppd}px;border-left:1.5px solid var(--accent)"></div>`

  $main.innerHTML = topbar('基幹刷新', 'ガント', extra) + `
    <div class="bar2">
      <span class="chip"><i class="ti ti-pin" style="color:var(--tx)"></i><b>設計フェーズ</b></span>
      <span style="width:1px;height:16px;background:var(--line);margin:0 4px"></span>
      <span class="chip">担当者 <b>佐藤, 田中, 鈴木, 高橋</b><i class="ti ti-x"></i></span>
      <span class="chip">状態 <b>完了以外 + 完了(今週)</b><i class="ti ti-x"></i></span>
      <span class="chip">ソート <b>完了予定日 ↑</b><i class="ti ti-x"></i></span>
      <span class="chip add"><i class="ti ti-plus"></i>条件</span>
      <div class="sp"></div>
      <div class="seg"><b class="on">ツリー</b><b>フラット</b></div>
      <span class="btn"><i class="ti ti-bookmark"></i>表示を保存</span>
    </div>
    <div class="mini">${mini}</div>
    <div class="grid">
      <div class="hd"><div class="cols">${hdCols}</div><div class="tl" style="width:${tw}px;height:44px">${ax.hd}</div></div>
      ${rows}${dep}
      ${cols ? `<div class="colmenu" style="left:4px;top:40px">
        <div class="t">表示する列</div>
        ${[['キー', 1], ['担当', 1], ['状態', 1], ['工数h（予定/実績）', 1], ['開始（予定/実績）', 0], ['終了（予定/実績）', 0], ['差異', 0], ['マイルストーン', 0], ['種別', 0], ['カテゴリー', 0], ['優先度', 0]].map(([n, on]) => `<div class="o"><span class="ck ${on ? 'on' : ''}"></span>${n}</div>`).join('')}
        <div class="sep"></div>
        <div class="o"><i class="ti ti-layout-sidebar-left-collapse"></i>表をたたむ<em>Ctrl+\\</em></div>
        <div class="t">表とガントの境目はドラッグで幅を調整</div>
      </div>` : ''}
      ${!dialog && !cols && !wide && !clean ? `
      ${(() => { let yy = 0; for (const r of ROWS) { if (r.key === 'KAN-21') break; yy += r.g ? GH : RH }
        const L = tblW + x('2026-12-09'), W0 = 7 * ppd, W1 = 9 * ppd, T = 44 + yy
        return `<div class="from" style="left:${L}px;top:${T + 5}px;width:${W0}px;height:9px"></div>
          <div class="rsz" style="left:${L}px;top:${T + 6}px;width:${W1}px"><i></i></div>
          <div class="dragpill" style="left:${L + W1 + 14}px;top:${T - 1}px"><b>期限 12/15 → 12/17</b><span class="dim">+2営業日</span></div>
          <div class="cursor rcur" style="left:${L + W1 - 9}px;top:${T + 9}px"><i class="ti ti-arrows-horizontal"></i></div>` })()}
      <div class="tip" style="left:${tblW + 17 * 12}px;top:${44 + 30 + 32 + 4}px">
        <b>KAN-11 一覧画面設計</b><br>
        <span class="k">予定</span>&nbsp; 11/30 〜 12/02（3営業日）<br>
        <span class="k">実績</span>&nbsp; 12/01 〜 12/04（4営業日）<br>
        <span class="k">終了</span>&nbsp; <span class="r">予定より +2営業日</span>
      </div>
      <div class="pop" style="left:${32 + 66 + 200 - 60}px;top:${44 + 30 + 32 * 4 + 32}px">
        <input value="" placeholder="担当者を検索">
        <div class="o"><span class="nm">佐藤</span>佐藤 健</div>
        <div class="o on"><span class="nm">鈴木</span>鈴木 美咲<i class="ti ti-check" style="margin-left:auto"></i></div>
        <div class="o"><span class="nm">田中</span>田中 翔</div>
        <div class="o"><span class="nm">高橋</span>高橋 由衣</div>
        <div class="o" style="color:var(--tx3)"><i class="ti ti-user-off"></i>未割当</div>
      </div>` : ''}
    </div>
    <div class="legend">
      <span><i class="lg" style="background:var(--plan)"></i>予定</span>
      <span><i class="lg" style="background:var(--act)"></i>実績</span>
      <span><i class="lg" style="background:repeating-linear-gradient(-45deg,var(--act) 0 4px,#5d7cab 4px 7px)"></i>実績（進行中）</span>
      <span><i class="lg" style="background:var(--late)"></i>予定超過</span>
      <span><span style="color:var(--ms)">◆</span>マイルストーン</span>
      <span>→ 先行・後続</span>
      <span>${allcols ? '工数・開始・終了' : '工数'}は 上段＝予定／下段＝実績</span><span><i class="lg" style="background:var(--wk)"></i>土日</span>
      <span><i class="lg" style="background:var(--hol)"></i>祝日</span>
      <div class="sp"></div><span style="color:var(--tx3)">差異は営業日</span>
    </div>
    ${!clean ? `
    <div class="actionbar"><span>3件を選択中</span>
      <a><i class="ti ti-user"></i>担当者</a><a><i class="ti ti-circle-dashed"></i>状態</a>
      <a><i class="ti ti-flag"></i>マイルストーン</a>
      <a><i class="ti ti-hierarchy-2"></i>親を設定</a><a><i class="ti ti-x"></i></a></div>
    ${dialog ? '' : '<div class="toast"><span class="okc"><i class="ti ti-check"></i></span>KAN-14 を「処理済み」にしました<a>取り消し</a></div>'}` : ''}`
  function cell(v, i, edit) { return `<div class="c ${edit ? 'edit' : ''}" style="width:${COLS[i][1]}px;${i === 0 ? 'text-align:center' : ''}">${v}</div>` }
  if (allcols) {
    // 表とガントの境目をドラッグしている状態（境目に青い線）
    $main.querySelector('.grid').insertAdjacentHTML('beforeend', `<div class="splitter" style="left:${tblW}px"></div>`)
    $main.querySelector('.splitter').style.cssText += ';cursor:col-resize'
    $main.querySelector('.splitter').classList.add('on')
  }
  if (nav) {
    // 範囲プリセット（ボタンの下に開く）と、時間軸ヘッダの右クリックメニュー（12/14の上で開いた例）
    const b = document.getElementById('rangebtn').getBoundingClientRect(), m = $main.getBoundingClientRect()
    $main.insertAdjacentHTML('beforeend', `<div class="colmenu" style="left:${b.left - m.left}px;top:${b.bottom - m.top + 6}px;width:236px">
      <div class="t">この範囲がちょうど収まるよう表示</div>
      <div class="o"><i class="ti ti-calendar-month"></i>今月<em>12/01〜12/31</em></div>
      <div class="o"><i class="ti ti-calendar-stats"></i>今四半期<em>10/01〜12/31</em></div>
      <div class="o"><i class="ti ti-flag"></i>次のマイルストーンまで<em>〜12/11</em></div>
      <div class="sep"></div>
      <div class="o"><i class="ti ti-arrows-horizontal"></i>全期間<em>10/05〜6/30</em></div>
    </div>`)
    const hx = tblW + x('2026-12-14') + ppd * 2
    $main.querySelector('.grid').insertAdjacentHTML('beforeend', `<div class="colmenu" style="left:${hx}px;top:38px;width:214px">
      <div class="t">12/14（月）</div>
      <div class="o"><i class="ti ti-arrow-bar-to-left"></i>ここを起点にする</div>
      <div class="o"><i class="ti ti-arrow-bar-right"></i>この日以降を選択</div>
      <div class="sep"></div>
      <div class="o"><i class="ti ti-focus-2"></i>今日へ</div>
    </div>`)
    // 右クリックした日の列を薄く示す
    $main.querySelector('.grid').insertAdjacentHTML('beforeend', `<div style="position:absolute;top:0;bottom:0;left:${tblW + x('2026-12-14')}px;width:${ppd}px;background:#2F6FEB14;pointer-events:none"></div>`)
  }
  if (dialog) {
    // ドラッグ中の状態：選択3件＋後続1件の移動先をゴーストで表示
    const grid = $main.querySelector('.grid')
    const top0 = 44, shift = 3 * ppd + 2 * ppd // +3営業日（週末をまたぐ分を含む見た目）
    const sel = { 'KAN-22': ['2026-12-14', '2026-12-21', 5], 'KAN-23': ['2026-12-17', '2026-12-25', 5], 'KAN-24': ['2026-12-21', '2027-01-08', 5], 'KAN-31': ['2027-01-12', '2027-01-22', 3] }
    let yy = 0, html = ''
    for (const r of ROWS) {
      if (r.g) { yy += GH; continue }
      if (sel[r.key]) {
        const [ps, pe, dd] = sel[r.key]
        const L = tblW + x(ps), W = (D(pe) - D(ps) + 1) * ppd
        const succ = r.key === 'KAN-31'
        html += `<div class="ghost ${succ ? 'succ' : ''}" style="left:${L + dd * ppd}px;top:${top0 + yy + 5}px;width:${W}px"></div>`
        html += `<div class="from" style="left:${L}px;top:${top0 + yy + 5}px;width:${W}px"></div>`
      }
      yy += RH
    }
    // KAN-31 を選択行扱いにしないが、後続として薄くハイライト
    grid.insertAdjacentHTML('beforeend', html + `
      <div class="dragpill" style="left:${tblW + x('2026-12-17') + 90}px;top:${top0 + 30 * 2 + 32 * 7 - 36}px">
        <b>+3営業日</b><span>12/14 → 12/17</span><span class="dim">3件 ＋ 後続1件</span></div>
      <div class="cursor" style="left:${tblW + x('2026-12-19') + 4}px;top:${top0 + 30 * 2 + 32 * 9 + 10}px"><i class="ti ti-hand-grab"></i></div>`)
    $main.querySelector('.actionbar')?.remove()
    $main.insertAdjacentHTML('beforeend', `<div class="hintbar"><span><kbd>Shift</kbd>暦日で動かす</span><span><kbd>Alt</kbd>選択した課題だけ（子・後続は動かさない）</span><span><kbd>Esc</kbd>やめる</span><span><kbd>←</kbd><kbd>→</kbd>選択中を1日ずつ</span></div>`)
  }
}

// ───────── ロードマップ ─────────
function roadmap() {
  const origin = D('2026-10-01'), ppd = 3.4, days = 365
  const ax = timeAxis(origin, days, ppd, 'month')
  const x = s => (D(s) - origin) * ppd, tw = days * ppd
  const PJ = [
    { n: '基幹刷新', k: 'KAN', c: '#7FB4FF', s: '2026-10-05', e: '2027-06-30', a: '2026-12-05', m: [['要件定義', '2026-11-27'], ['基本設計', '2026-12-11'], ['詳細設計', '2026-12-25'], ['実装完了', '2027-01-22'], ['結合テスト', '2027-03-31'], ['本番移行', '2027-06-30']], lift: 1 },
    { n: '販売管理', k: 'SAL', c: '#7DDBB1', s: '2026-09-01', e: '2027-01-29', a: '2026-12-05', m: [['設計', '2026-10-30'], ['実装', '2026-12-18'], ['受入テスト', '2027-01-15'], ['リリース', '2027-01-29']] },
    { n: 'モバイル対応', k: 'MOB', c: '#E9B872', s: '2026-11-16', e: '2027-03-31', a: '2026-12-05', m: [['UI設計', '2026-12-25'], ['β版', '2027-02-26'], ['公開', '2027-03-31']] },
    { n: '人事評価', k: 'HRE', c: '#C39BF5', s: '2027-01-11', e: '2027-09-17', m: [['キックオフ', '2027-01-11'], ['要件確定', '2027-03-12'], ['稼働', '2027-09-17']] },
  ]
  let rows = ''
  for (const p of PJ) {
    const s = Math.max(D(p.s), origin)
    let tl = ax.bg + `<div class="rmbar" style="left:${(s - origin) * ppd}px;width:${(D(p.e) - s) * ppd}px;${D(p.s) < origin ? 'border-radius:0 5px 5px 0' : ''}"></div>`
    if (p.a) tl += `<div class="rmact" style="left:${(s - origin) * ppd}px;width:${(D(p.a) - s) * ppd}px;${D(p.s) < origin ? 'border-radius:0' : ''}"></div>`
    p.m.forEach(([n, d], i) => { tl += `<div class="rmd" style="left:${x(d) - 7}px"></div><div class="rml" style="left:${x(d)}px;top:${i % 2 ? 66 : 40}px">${n}<br><small>${fmt(D(d))}</small></div>` })
    rows += `<div class="rw ${p.lift ? 'lift' : ''}"><div class="cols"><div class="c" style="width:220px"><div class="pj"><span class="dot" style="background:${p.c};margin-top:5px"></span><div><b>${p.n}</b><small>${p.k} · ${fmt(D(p.s))} 〜 ${fmt(D(p.e))}</small>${p.lift ? '<div class="hint"><i class="ti ti-arrows-maximize"></i>クリックでガントを開く</div>' : ''}</div></div></div></div>
      <div class="tl" style="width:${tw}px">${tl}${ax.today}</div></div>`
  }
  const extra = `<div class="seg"><b>週</b><b class="on">月</b><b>四半期</b></div>
    <div class="field"><i class="ti ti-calendar"></i>起点 <b>2026/10/01</b></div>
    <span class="btn"><i class="ti ti-arrow-back-up"></i>起点へ</span>
    <span class="btn icon"><i class="ti ti-refresh"></i></span><span class="btn"><i class="ti ti-download"></i>出力</span>`
  $main.innerHTML = topbar('全プロジェクト', 'ロードマップ', extra) + `
    <div class="bar2"><span class="chip">プロジェクト <b>4件</b><i class="ti ti-x"></i></span><span class="chip add"><i class="ti ti-plus"></i>条件</span></div>
    <div class="grid rm">
      <div class="hd"><div class="cols"><div class="c" style="width:220px">プロジェクト</div></div><div class="tl" style="width:${tw}px;height:44px">${ax.hd}</div></div>
      ${rows}
    </div>
    <div class="legend"><span><i class="lg" style="background:var(--plan)"></i>予定期間</span><span><i class="lg" style="background:var(--act)"></i>実績（今日まで）</span><span><span style="color:var(--ms)">◆</span>マイルストーン</span></div>`
}

// ───────── 大線表（プロジェクトの工程＝マイルストーン単位の全体予定。報告用） ─────────
function masterplan() {
  const origin = D('2026-10-01'), end = D('2027-07-31'), ppd = 2.55
  const days = end - origin + 1, tw = Math.round(days * ppd)
  const x = s => (D(s) - origin) * ppd
  const t = x(TODAY) + ppd / 2
  // 月の区切り
  let hd = '', bg = ''
  for (let n = origin; n <= end; n++) {
    const d = new Date(n * 864e5)
    if (d.getUTCDate() !== 1) continue
    const L = (n - origin) * ppd, m = d.getUTCMonth() + 1
    hd += `<div class="thd" style="left:${L + 6}px;top:${m === 1 || n === origin ? 6 : 6}px;color:var(--tx2);font-weight:500">${m === 1 || n === origin ? `<span class="yr">${d.getUTCFullYear()}年</span>` : ''}${m}月</div>`
    bg += `<div class="mcol" style="left:${L}px"></div>`
  }
  // 工程（マイルストーン）。p＝進み（完了した課題の予定時間の割合）、f＝見込みの終わり、kids＝開いた工程の親課題
  const PH = [
    { n: '要件定義', s: '2026-10-05', e: '2026-11-27', done: 8, all: 8, p: 1 },
    { n: '基本設計', s: '2026-11-02', e: '2026-12-11', done: 3, all: 5, p: 0.6, f: '2026-12-18', memo: '帳票の仕様が顧客確認待ち（回答 12/9 予定）' },
    { n: '詳細設計', s: '2026-11-30', e: '2026-12-25', done: 1, all: 7, p: 0.2, open: true,
      kids: [['API設計', '2026-12-09', '2026-12-25', 0.1, '田中'], ['画面詳細設計', '2026-11-30', '2026-12-18', 0.35, '佐藤'], ['DB詳細設計', '2026-12-07', '2026-12-22', 0.15, '高橋']] },
    { n: '実装', s: '2026-12-21', e: '2027-02-19', done: 0, all: 14, p: 0, memo: '1月から1名追加の予定' },
    { n: '結合テスト', s: '2027-02-22', e: '2027-03-31', done: 0, all: 6, p: 0 },
    { n: '総合テスト・受入', s: '2027-04-01', e: '2027-05-28', done: 0, all: 4, p: 0 },
    { n: '本番移行', s: '2027-06-01', e: '2027-06-30', done: 0, all: 3, p: 0 },
  ]
  const RH = 46, KH = 30
  let rows = '', y = 0, pts = [`${t},0`]
  const band = (s, e, p, f, kid) => {
    const L = x(s), W = x(e) - L + ppd
    let h = `<div class="mpb ${kid ? 'k' : ''}" style="left:${L}px;width:${W}px"></div>`
    if (p > 0) h += `<div class="mpp ${kid ? 'k' : ''}" style="left:${L}px;width:${W * p}px"></div>`
    if (f) h += `<div class="mpf" style="left:${L + W}px;width:${x(f) - x(e)}px"></div>`
    return h
  }
  // イナズマ線：今日の線から各工程の「進んだ位置」へ折れて戻る。終わった工程と始まる前の工程は今日の線のまま
  const zig = (s, e, p, top, h) => {
    const started = D(s) <= D(TODAY)
    const px = !started || p >= 1 ? t : x(s) + (x(e) - x(s) + ppd) * p
    pts.push(`${t},${top}`, `${px},${top + h / 2}`, `${t},${top + h}`)
  }
  for (const ph of PH) {
    zig(ph.s, ph.e, ph.p, y, RH)
    rows += `<div class="mpr" style="height:${RH}px">
      <div class="mpc mnm">${ph.kids ? `<i class="ti ti-chevron-${ph.open ? 'down' : 'right'}"></i>` : '<i class="ti ti-chevron-right" style="visibility:hidden"></i>'}<b>${ph.n}</b></div>
      <div class="mpc mper">${fmt(D(ph.s))} 〜 ${fmt(D(ph.e))}</div>
      <div class="mpc mcnt">${ph.done} / ${ph.all}件</div>
      <div class="mpt" style="width:${tw}px">${band(ph.s, ph.e, ph.p, ph.f)}<div class="dia" style="left:${x(ph.e) + ppd / 2 - 5}px;top:${RH / 2 - 5}px"></div></div>
      <div class="mpc mmemo">${ph.memo ?? ''}</div>
    </div>`
    y += RH
    if (ph.open) for (const [n, s, e, p, who] of ph.kids) {
      zig(s, e, p, y, KH)
      rows += `<div class="mpr kid" style="height:${KH}px">
        <div class="mpc mnm"><span class="nmk">${n}</span><span class="who">${who}</span></div>
        <div class="mpc mper">${fmt(D(s))} 〜 ${fmt(D(e))}</div>
        <div class="mpc mcnt"></div>
        <div class="mpt" style="width:${tw}px">${band(s, e, p, null, true)}</div>
        <div class="mpc mmemo"></div>
      </div>`
      y += KH
    }
  }
  pts.push(`${t},${y}`)
  const extra = `<div class="seg"><b>ガント</b><b class="on">大線表</b></div>
    <div class="seg"><b class="on">月</b><b>四半期</b></div>
    <div class="field"><i class="ti ti-calendar"></i>期間 <b>2026/10 〜 2027/07</b></div>
    <span class="btn on"><i class="ti ti-bolt"></i>イナズマ線</span>
    <span class="btn"><i class="ti ti-download"></i>出力</span>`
  $main.innerHTML = topbar('基幹刷新', '大線表', extra) + `
    <div class="mp">
      <div class="mph">
        <div class="mpc mnm">工程（マイルストーン）</div><div class="mpc mper">予定</div><div class="mpc mcnt">完了</div>
        <div class="mpt" style="width:${tw}px">${hd}</div>
        <div class="mpc mmemo">備考（マイルストーンの説明）</div>
      </div>
      <div class="mpbody">
        <div class="mpbg" style="width:${tw}px">${bg}</div>
        ${rows}
        <svg class="zig" width="${tw}" height="${y}" style="left:var(--mpl)"><polyline points="${pts.join(' ')}" /></svg>
        <div class="today" style="left:calc(var(--mpl) + ${t}px)"></div>
      </div>
    </div>
    <div class="legend">
      <span><i class="lg" style="background:#C9D3E3"></i>予定</span>
      <span><i class="lg" style="background:#5C7CB0"></i>進んだ分（完了した課題の予定時間の割合）</span>
      <span><i class="lg fcl"></i>見込み（今のままだと終わりそうな日）</span>
      <span><span style="color:var(--ms)">◆</span>期日</span>
      <span><i class="lg" style="background:#E0574F;height:2px"></i>イナズマ線（今日の時点の進み。左に折れると遅れ、右に折れると先行）</span>
      <div class="sp"></div><span style="color:var(--tx3)">今日 12/05</span>
    </div>`
}

// ───────── 大線表（全プロジェクト）：1行＝1プロジェクト。工程の帯を並べ、進み・見込み・イナズマ線を重ねる ─────────
function masterplanAll() {
  const origin = D('2026-09-01'), end = D('2027-09-30'), ppd = 2.05
  const days = end - origin + 1, tw = Math.round(days * ppd)
  const x = s => (D(s) - origin) * ppd
  const t = x(TODAY) + ppd / 2
  let hd = '', bg = ''
  for (let n = origin; n <= end; n++) {
    const d = new Date(n * 864e5)
    if (d.getUTCDate() !== 1) continue
    const L = (n - origin) * ppd, m = d.getUTCMonth() + 1
    hd += `<div class="thd" style="left:${L + 5}px;color:var(--tx2);font-weight:500">${m === 1 || n === origin ? `<span class="yr">${d.getUTCFullYear()}年</span>` : ''}${m}月</div>`
    bg += `<div class="mcol" style="left:${L}px"></div>`
  }
  // ph＝[工程, 開始, 期日, 進み]。cur＝今の工程、f＝見込みの終わり、memo＝今の工程のマイルストーンの説明
  const PJ = [
    { n: '基幹刷新', k: 'KAN', c: '#7FB4FF', done: 24, all: 47, p: 0.38, cur: '基本設計', f: '2027-07-07',
      ph: [['要件定義', '2026-10-05', '2026-11-27', 1], ['基本設計', '2026-11-02', '2026-12-11', 0.6], ['詳細設計', '2026-11-30', '2026-12-25', 0.2], ['実装', '2026-12-21', '2027-02-19', 0], ['結合テスト', '2027-02-22', '2027-03-31', 0], ['総合テスト', '2027-04-01', '2027-05-28', 0], ['移行', '2027-06-01', '2027-06-30', 0]],
      memo: '基本設計：帳票の仕様が顧客確認待ち（回答 12/9 予定）' },
    { n: '販売管理', k: 'SAL', c: '#7DDBB1', done: 31, all: 40, p: 0.8,
      ph: [['設計', '2026-09-01', '2026-10-30', 1], ['実装', '2026-11-02', '2026-12-18', 0.85], ['受入テスト', '2026-12-21', '2027-01-15', 0], ['リリース', '2027-01-18', '2027-01-29', 0]],
      cur: '実装', memo: '' },
    { n: 'モバイル対応', k: 'MOB', c: '#E9B872', done: 3, all: 26, p: 0.12, cur: 'UI設計', f: '2027-04-23',
      ph: [['UI設計', '2026-11-16', '2026-12-25', 0.3], ['β版開発', '2026-12-28', '2027-02-26', 0], ['公開準備', '2027-03-01', '2027-03-31', 0]],
      memo: 'UI設計：デザイン会社の決定が2週間遅れ' },
    { n: '物流連携', k: 'LOG', c: '#F29CB4', done: 9, all: 18, p: 0.5, cur: '連携テスト',
      ph: [['IF設計', '2026-10-01', '2026-11-13', 1], ['連携テスト', '2026-11-16', '2026-12-25', 0.45], ['本番切替', '2027-01-12', '2027-01-29', 0]],
      memo: '' },
    { n: '人事評価', k: 'HRE', c: '#C39BF5', done: 0, all: 12, p: 0, cur: '—',
      ph: [['要件定義', '2027-01-11', '2027-03-12', 0], ['開発', '2027-03-15', '2027-07-30', 0], ['稼働準備', '2027-08-02', '2027-09-17', 0]],
      memo: '1/11 キックオフ' },
  ]
  const RH = 84
  let rows = '', y = 0, pts = [`${t},0`]
  for (const pj of PJ) {
    const s0 = pj.ph[0][1], e0 = pj.ph[pj.ph.length - 1][2]
    // プロジェクト全体を1本の帯にし、工程の期日を◆で並べる（工程は期間が重なるので、帯を並べると読めない）
    const curPh = pj.ph.find(p => p[0] === pj.cur)
    const started = D(s0) <= D(TODAY)
    // 進んだ位置：今の工程の開始＋その工程の進み（イナズマ線の折れる先と同じ）
    const px = curPh && started ? x(curPh[1]) + (x(curPh[2]) - x(curPh[1]) + ppd) * curPh[3] : t
    const L0 = x(s0), W0 = x(e0) - L0 + ppd
    let tl = `<div class="mpb seg" style="left:${L0}px;width:${W0}px"></div>`
    if (started) tl += `<div class="mpp seg" style="left:${L0}px;width:${px - L0}px"></div>`
    if (pj.f) tl += `<div class="mpf" style="left:${L0 + W0}px;width:${x(pj.f) - x(e0)}px;top:20px;margin-top:0"></div>`
    pj.ph.forEach(([n, s, e], i) => {
      const cx = x(e) + ppd / 2
      tl += `<div class="dia" style="left:${cx - 5}px;top:22px"></div>`
      tl += `<div class="mpl2 ${n === pj.cur ? 'cur' : ''}" style="left:${cx}px;top:${36 + (i % 3) * 14}px">${n} ${fmt(D(e))}</div>`
    })
    pts.push(`${t},${y}`, `${px},${y + 27}`, `${t},${y + RH}`)
    rows += `<div class="mpr" style="height:${RH}px">
      <div class="mpc mnm"><i class="ti ti-chevron-right"></i><span class="dot" style="background:${pj.c}"></span><b>${pj.n}</b></div>
      <div class="mpc mper">${fmt(D(s0))} 〜 ${fmt(D(e0))}${pj.f ? `<br><span class="fw">見込み ${fmt(D(pj.f))}</span>` : ''}</div>
      <div class="mpc mcnt">${pj.done} / ${pj.all}件</div>
      <div class="mpt" style="width:${tw}px">${tl}</div>
      <div class="mpc mmemo">${pj.memo}</div>
    </div>`
    y += RH
  }
  pts.push(`${t},${y}`)
  const extra = `<div class="seg"><b class="on">月</b><b>四半期</b></div>
    <div class="field"><i class="ti ti-calendar"></i>期間 <b>2026/09 〜 2027/09</b></div>
    <span class="btn on"><i class="ti ti-bolt"></i>イナズマ線</span>
    <span class="btn"><i class="ti ti-download"></i>出力</span>`
  $main.innerHTML = topbar('全プロジェクト', '大線表', extra) + `
    <div class="bar2"><span class="chip">プロジェクト <b>5件</b><i class="ti ti-x"></i></span><span class="chip add"><i class="ti ti-plus"></i>条件</span><div class="sp"></div><span style="font-size:11.5px;color:var(--tx3)">▸ で工程を開く ／ 名前を押すとそのプロジェクトの大線表へ</span></div>
    <div class="mp all">
      <div class="mph">
        <div class="mpc mnm">プロジェクト</div><div class="mpc mper">予定</div><div class="mpc mcnt">完了</div>
        <div class="mpt" style="width:${tw}px">${hd}</div>
        <div class="mpc mmemo">備考（今の工程の説明）</div>
      </div>
      <div class="mpbody">
        <div class="mpbg" style="width:${tw}px">${bg}</div>
        ${rows}
        <svg class="zig" width="${tw}" height="${y}" style="left:var(--mpl)"><polyline points="${pts.join(' ')}" /></svg>
        <div class="today" style="left:calc(var(--mpl) + ${t}px)"></div>
      </div>
    </div>
    <div class="legend">
      <span><i class="lg" style="background:#C9D3E3"></i>予定（最初の工程の開始〜最後の期日）</span>
      <span><i class="lg" style="background:#5C7CB0"></i>進んだ分</span>
      <span><i class="lg fcl"></i>見込み</span>
      <span><span style="color:var(--ms)">◆</span>工程の期日（マイルストーン）</span>
      <span><b style="color:var(--tx);font-weight:600">太字</b>＝今の工程</span>
      <span><i class="lg" style="background:#E0574F;height:2px"></i>イナズマ線（今の工程の進み）</span>
      <div class="sp"></div><span style="color:var(--tx3)">今日 12/05</span>
    </div>`
}

// ───────── メンバー ─────────
function members({ focus } = {}) {
  const P = ['佐藤 健', '田中 翔', '鈴木 美咲', '高橋 由衣', '伊藤 大輔', '渡辺 彩']
  const W = ['12/07', '12/14', '12/21', '12/28', '01/04', '01/11', '01/18', '01/25', '02/01', '02/08', '02/15', '02/22']
  const V = [[5, 4, 6, 2, 3, 5, 4, 2, 1, 1, 0, 0], [3, 6, 7, 1, 2, 3, 3, 3, 2, 1, 1, 0], [2, 3, 3, 1, 4, 4, 2, 1, 1, 0, 0, 0], [4, 4, 5, 2, 5, 6, 6, 3, 2, 2, 1, 1], [1, 1, 2, 0, 2, 3, 3, 4, 4, 2, 2, 1], [0, 2, 2, 1, 1, 1, 2, 2, 3, 3, 2, 2]]
  const shade = v => v === 0 ? 'background:#FAFAF8;color:var(--tx3)' : `background:rgba(59,91,140,${0.08 + v * 0.11});color:${v >= 5 ? '#fff' : 'var(--tx)'}`
  let t = `<tr><th></th>${W.map((w, i) => `<th>W${50 + i > 53 ? 50 + i - 53 : 50 + i}<br>${w}</th>`).join('')}</tr>`
  P.forEach((p, i) => { t += `<tr><td class="n"><span class="nm">${p.slice(0, 2)}</span>&nbsp; ${p}</td>${V[i].map((v, j) => `<td><div class="hc ${i === 1 && j === 2 ? 'focus' : ''}" style="${shade(v)};line-height:28px">${v || ''}</div></td>`).join('')}</tr>` })
  // メンバー別ガント
  const origin = D('2026-11-30'), ppd = 9, days = 70
  const ax = timeAxis(origin, days, ppd, 'week'), x = s => (D(s) - origin) * ppd, tw = days * ppd
  const G = [['田中 翔', [['KAN-12', '詳細画面設計', '2026-12-02', '2026-12-08', '2026-12-03', null], ['KAN-21', '認証API設計', '2026-12-09', '2026-12-15'], ['SAL-41', '請求書出力改修', '2026-12-14', '2026-12-24'], ['MOB-08', 'ログイン画面', '2026-12-16', '2026-12-25']]],
    ['鈴木 美咲', [['KAN-13', '帳票設計', '2026-12-03', '2026-12-10'], ['KAN-23', '在庫API設計', '2026-12-17', '2026-12-25']]]]
  // セルを押した状態（田中 翔 · W52）：その人の、その週に期間が掛かる課題だけを開始日順に出し、週の列を薄く示す
  if (focus) G.splice(0, G.length, ['田中 翔', [['SAL-41', '請求書出力改修', '2026-12-14', '2026-12-24'], ['MOB-08', 'ログイン画面', '2026-12-16', '2026-12-25'],
    ['SAL-47', '請求データ移行確認', '2026-12-18', '2026-12-28'], ['SAL-44', '帳票レイアウト修正', '2026-12-21', '2026-12-23'], ['MOB-12', '画面遷移レビュー', '2026-12-21', '2026-12-22'],
    ['SAL-45', '受入テスト準備', '2026-12-22', '2027-01-08'], ['MOB-11', 'プッシュ通知設計', '2026-12-24', '2027-01-06']]])
  const band = focus ? `<div style="position:absolute;top:0;bottom:0;left:${x('2026-12-21')}px;width:${7 * ppd}px;background:#2F6FEB14;pointer-events:none;z-index:1"></div>` : ''
  let rows = ''
  for (const [p, list] of G) {
    rows += `<div class="rw grp"><div class="cols"><div class="c" style="width:330px;font-weight:600"><i class="ti ti-chevron-down" style="color:var(--tx3)"></i> <span class="nm">${p.slice(0, 2)}</span>&nbsp; ${p} <span style="color:var(--tx3);font-weight:400">· ${list.length}件</span></div></div><div class="tl" style="width:${tw}px">${ax.bg}${band}${ax.today}</div></div>`
    for (const [k, n, ps, pe, as] of list) {
      let bars = `<div class="b p" style="left:${x(ps)}px;width:${(D(pe) - D(ps) + 1) * ppd}px"></div>`
      if (as) bars += `<div class="b a run" style="left:${x(as)}px;width:${(D(TODAY) - D(as) + 1) * ppd}px"></div>`
      rows += `<div class="rw"><div class="cols"><div class="c" style="width:330px;padding-left:40px"><span class="pjtag">${k.split('-')[0]}</span><span class="key">${k}</span>&nbsp; ${n}</div></div><div class="tl" style="width:${tw}px">${ax.bg}${band}${bars}${ax.today}</div></div>`
    }
  }
  const extra = `<div class="seg"><b class="on">課題数</b><b>予定時間</b></div>
    <div class="field"><i class="ti ti-calendar"></i>起点 <b>2026/12/07</b></div>
    <span class="btn icon"><i class="ti ti-refresh"></i></span><span class="btn"><i class="ti ti-download"></i>出力</span>`
  $main.innerHTML = topbar('全プロジェクト', 'メンバー', extra) + `
    <div class="bar2"><span class="chip">プロジェクト <b>KAN, SAL, MOB</b><i class="ti ti-x"></i></span><span class="chip">状態 <b>完了以外</b><i class="ti ti-x"></i></span><span class="chip add"><i class="ti ti-plus"></i>条件</span></div>
    <div class="h2">負荷（週ごとに期間が重なる課題の数）</div>
    <div class="heat" style="position:relative"><table>${t}</table>
      <div class="tip" style="left:${18 + 126 + 3 * 92 + 60}px;top:96px;${focus ? 'display:none' : ''}"><b>田中 翔 · W52（12/21〜）</b><br><span class="k">7件</span>&nbsp; KAN 4 · SAL 2 · MOB 1<br><span class="k">予定時間</span>&nbsp; 46h</div></div>
    <div class="h2">メンバー別ガント ${focus ? '<span class="chip" style="font-weight:400">担当 <b>田中 翔</b> · <b>W52（12/21〜12/27）</b><i class="ti ti-x"></i></span>' : ''}<span class="sp"></span><span style="font-weight:400;color:var(--tx3)">${focus ? '同じセルをもう一度押すか × で全員に戻る' : 'ヒートマップのセルを押すと、その人・その週に絞って表示'}</span></div>
    <div class="grid" style="flex:none">
      <div class="hd"><div class="cols"><div class="c" style="width:330px">担当者 / 課題</div></div><div class="tl" style="width:${tw}px;height:44px">${ax.hd}</div></div>
      ${rows}
    </div>`
}

// ───────── メンバー（改）：GitHub風の正方形ヒートマップ。人を押すとその人だけにして、広くガントを出す ─────────
function membersSq({ person } = {}) {
  const P = ['佐藤 健', '田中 翔', '鈴木 美咲', '高橋 由衣', '伊藤 大輔', '渡辺 彩', '山本 拓', '中村 葵', '小林 陽', '加藤 真']
  const start = D('2026-11-30'), WEEKS = 52
  // 週ごとの件数（見本用の決まった値）
  const val = (i, w) => { const h = Math.sin((i + 1) * 12.9898 + w * 78.233) * 43758.5453; const r = h - Math.floor(h); const base = w < 20 ? 5 - w / 5 : w < 36 ? 2 : 1; return Math.max(0, Math.round(r * base * 1.6 - (i % 3 === 2 ? 1 : 0))) }
  const lv = v => (v === 0 ? 0 : v <= 1 ? 1 : v <= 3 ? 2 : v <= 5 ? 3 : 4)
  const C = ['#EEEDE9', '#C9D3E3', '#97A9C8', '#6681AD', '#3B5B8C']
  const people = person ? [person] : P
  // 月のラベル（その月の最初の週の上）
  const S = 19
  let months = '', prev = -1, lastX = -99
  for (let w = 0; w < WEEKS; w++) {
    const d = new Date((start + w * 7) * 864e5), m = d.getUTCMonth()
    // 月の変わり目の週に出す。前のラベルと近すぎるときは出さない
    if (m !== prev && w * S - lastX >= 40) { months += `<span style="left:${w * S}px">${m === 0 ? `${d.getUTCFullYear()}年` : `${m + 1}月`}</span>`; lastX = w * S }
    prev = m
  }
  const todayW = Math.floor((D(TODAY) - start) / 7)
  const selW = 3
  let rows = ''
  for (const p of people) {
    const i = P.indexOf(p)
    let cells = ''
    for (let w = 0; w < WEEKS; w++) {
      const v = val(i, w)
      cells += `<i style="background:${C[lv(v)]}" class="${person && w === selW ? 'sel' : ''} ${!person && i === 1 && w === 3 ? 'hov' : ''}"></i>`
    }
    rows += `<div class="sqr ${person ? 'on' : ''}"><span class="who"><span class="nm">${p.slice(0, 2)}</span>${p}</span><div class="cells">${cells}</div></div>`
  }
  const legend = `<div class="sqlg">少 ${C.map(c => `<i style="background:${c}"></i>`).join('')} 多<span class="sep"></span>週ごとに期間が重なる課題の数</div>`
  const tip = person ? '' : `<div class="tip" style="left:${18 + 150 + 4 * S + 6}px;top:${6 + 18 + 1 * 20 - 26}px"><b>田中 翔 · 12/21の週</b><br><span class="k">7件</span>&nbsp; 基幹刷新 4 · 販売管理 2 · モバイル対応 1<br><span class="k">予定時間</span>&nbsp; 46h</div>`
  const head = `<div class="h2">${person
    ? `<span class="back"><i class="ti ti-arrow-left"></i>全員</span><span>負荷</span>`
    : '負荷'}<span class="sp"></span><span style="font-weight:400;color:var(--tx3)">${person ? 'マスを押すとその週を示す' : '人を押すと、その人の課題をガントで表示'}</span></div>`
  const extra = `<div class="seg"><b class="on">課題数</b><b>予定時間</b></div>
    <div class="field"><i class="ti ti-calendar"></i>起点 <b>2026/11/30</b></div>
    <span class="btn icon"><i class="ti ti-refresh"></i></span><span class="btn"><i class="ti ti-download"></i>出力</span>`
  let gantt = ''
  if (person) {
    const origin = D('2026-11-23'), ppd = 12, days = 105
    const ax = timeAxis(origin, days, ppd, 'week'), x = q => (D(q) - origin) * ppd, tw = days * ppd
    const band = `<div style="position:absolute;top:0;bottom:0;left:${x('2026-12-21')}px;width:${7 * ppd}px;background:#2F6FEB14;pointer-events:none;z-index:1"></div>`
    const G = [['基幹刷新', '#7FB4FF', [['KAN-12', '詳細画面設計', '2026-12-02', '2026-12-08', '2026-12-03'], ['KAN-21', '認証API設計', '2026-12-09', '2026-12-15'], ['KAN-33', '画面実装（一覧）', '2027-01-05', '2027-01-22']]],
      ['販売管理', '#7DDBB1', [['SAL-41', '請求書出力改修', '2026-12-14', '2026-12-24'], ['SAL-47', '請求データ移行確認', '2026-12-18', '2026-12-28'], ['SAL-44', '帳票レイアウト修正', '2026-12-21', '2026-12-23'], ['SAL-45', '受入テスト準備', '2026-12-22', '2027-01-08']]],
      ['モバイル対応', '#E9B872', [['MOB-08', 'ログイン画面', '2026-12-16', '2026-12-25'], ['MOB-12', '画面遷移レビュー', '2026-12-21', '2026-12-22'], ['MOB-11', 'プッシュ通知設計', '2026-12-24', '2027-01-06']]]]
    let rws = ''
    for (const [pj, col, list] of G) {
      rws += `<div class="rw grp"><div class="cols"><div class="c" style="width:330px;font-weight:600"><i class="ti ti-chevron-down" style="color:var(--tx3)"></i>&nbsp;<span class="dot" style="background:${col};display:inline-block;margin-right:7px"></span>${pj} <span style="color:var(--tx3);font-weight:400">&nbsp;· ${list.length}件</span></div></div><div class="tl" style="width:${tw}px">${ax.bg}${band}${ax.today}</div></div>`
      for (const [k, n, ps, pe, as] of list) {
        let bars = `<div class="b p" style="left:${x(ps)}px;width:${(D(pe) - D(ps) + 1) * ppd}px"></div>`
        if (as) bars += `<div class="b a run" style="left:${x(as)}px;width:${(D(TODAY) - D(as) + 1) * ppd}px"></div>`
        rws += `<div class="rw"><div class="cols"><div class="c" style="width:330px;padding-left:40px"><span class="key">${k}</span>&nbsp; ${n}</div></div><div class="tl" style="width:${tw}px">${ax.bg}${band}${bars}${ax.today}</div></div>`
      }
    }
    gantt = `<div class="h2">${person} のガント <span style="font-weight:400;color:var(--tx3)">· 10件</span></div>
      <div class="grid" style="flex:1">
        <div class="hd"><div class="cols"><div class="c" style="width:330px">プロジェクト / 課題</div></div><div class="tl" style="width:${tw}px;height:44px">${ax.hd}</div></div>
        ${rws}
      </div>`
  }
  $main.innerHTML = topbar('全プロジェクト', 'メンバー', extra) + `
    <div class="bar2"><span class="chip">プロジェクト <b>基幹刷新, 販売管理, モバイル対応</b><i class="ti ti-x"></i></span><span class="chip">状態 <b>完了以外</b><i class="ti ti-x"></i></span><span class="chip add"><i class="ti ti-plus"></i>条件</span></div>
    ${head}
    <div class="sq" style="position:relative">
      <div class="mon" style="margin-left:150px">${months}<span class="td" style="left:${todayW * S + 5}px"></span></div>
      ${rows}
      ${person ? '' : legend}
      ${tip}
    </div>
    ${gantt}`
}

// ───────── マイルストーン ─────────
function milestones() {
  const origin = D('2026-10-01'), span = 270
  const M = [
    ['KAN', '基幹刷新', '要件定義', '2026-11-27', '2026-11-27', '0 / 12', 1],
    ['KAN', '基幹刷新', '基本設計完了', '2026-12-11', '2026-12-11', '3 / 9'],
    ['SAL', '販売管理', '実装', '2026-12-18', '2026-12-24', '6 / 21'],
    ['KAN', '基幹刷新', '詳細設計完了', '2026-12-25', '2026-12-25', '5 / 5'],
    ['MOB', 'モバイル対応', 'UI設計', '2026-12-25', '2027-01-08', '7 / 9'],
    ['SAL', '販売管理', '受入テスト', '2027-01-15', '2027-01-15', '14 / 14'],
    ['KAN', '基幹刷新', '実装完了', '2027-01-22', '2027-01-22', '18 / 18'],
    ['MOB', 'モバイル対応', 'β版', '2027-02-26', '2027-03-05', '22 / 22'],
    ['KAN', '基幹刷新', '結合テスト', '2027-03-31', '2027-03-31', '30 / 30'],
  ]
  const C = { KAN: '#7FB4FF', SAL: '#7DDBB1', MOB: '#E9B872' }
  const pct = s => ((D(s) - origin) / span * 100).toFixed(2) + '%'
  let tr = ''
  for (const [k, pj, n, due, last, rem, past] of M) {
    const over = D(last) > D(due)
    tr += `<tr class="${past ? 'past' : ''}"><td><span class="dot" style="background:${C[k]};display:inline-block"></span>${pj}</td><td style="font-weight:600;color:${past ? 'var(--tx3)' : 'var(--tx)'}">${n}</td>
      <td class="num">${fmt(D(due))}</td><td class="num" style="${over ? 'color:var(--tx);font-weight:600' : ''}">${fmt(D(last))}${over ? `<span style="color:var(--tx3);font-weight:400">（期日の${bizDiff(D(due), D(last))}営業日後）</span>` : ''}</td>
      <td class="prog">${rem}</td>
      <td style="width:420px"><div class="axis"><div class="ln"></div><div class="lt" style="left:${pct(TODAY)}"></div>
        <div class="span" style="left:${pct(due)};width:${((D(last) - D(due)) / span * 100).toFixed(2)}%"></div><div class="md" style="left:calc(${pct(due)} - 5px)"></div>
        ${over ? `<div style="position:absolute;top:4px;left:${pct(last)};width:2px;height:12px;background:var(--tx2);border-radius:1px"></div>` : ''}</div></td></tr>`
  }
  const extra = `<div class="seg"><b class="on">期日順</b><b>プロジェクト順</b></div>
    <div class="seg"><b>過去を隠す</b><b class="on">すべて</b></div>
    <span class="btn icon"><i class="ti ti-refresh"></i></span><span class="btn"><i class="ti ti-download"></i>出力</span>`
  $main.innerHTML = topbar('全プロジェクト', 'マイルストーン', extra) + `
    <div class="bar2"><span class="chip">プロジェクト <b>KAN, SAL, MOB</b><i class="ti ti-x"></i></span><span class="chip add"><i class="ti ti-plus"></i>条件</span></div>
    <div class="mst"><table>
      <tr><th>プロジェクト</th><th>マイルストーン</th><th>期日</th><th>配下の最も遅い期限</th><th>未完了 / 全体</th><th>10月 ・・・ 12月 ・・・ 2月 ・・・ 4月 ・・・ 6月</th></tr>${tr}</table></div>
    <div class="legend"><span><span style="color:var(--ms)">◆</span>期日</span><span><i class="lg" style="background:var(--planLine);height:4px"></i>期日から最も遅い期限まで</span><span><i class="lg" style="background:var(--tx);width:2px;height:12px"></i>今日</span></div>`
}

// ───────── マイルストーンに対する遅れの見せ方（案） ─────────
// 今日=2027/3/15、試作=3/31、量産試作=5/1 の例
function msGantt() {
  const T0 = '2027-03-15', origin = D('2027-02-15'), ppd = 9, days = 99, RH = 36, GH = 32
  const ax = timeAxis(origin, days, ppd, 'week', T0)
  const x = s => (D(s) - origin) * ppd, w = (a, b) => (D(b) - D(a) + 1) * ppd, tw = days * ppd
  const MS = { 試作: '2027-03-31', 量産試作: '2027-05-01' }
  // f: 見込み（開始, 終了）、crit: 見込みを決めている課題
  const R = [
    { g: '試作' },
    { key: 'PRT-01', name: '筐体設計', who: '佐藤', st: '完了', eh: 40, ah: 46, ps: '2027-02-15', pe: '2027-03-05', as: '2027-02-15', ae: '2027-03-08', ms: '試作' },
    { key: 'PRT-02', name: '基板設計', who: '田中', st: '処理中', eh: 60, ah: 34, ps: '2027-02-22', pe: '2027-03-19', as: '2027-02-26', f: ['2027-02-26', '2027-03-25'], ms: '試作' },
    { key: 'PRT-03', name: 'ファーム開発', who: '鈴木', st: '処理中', eh: 80, ah: 22, ps: '2027-03-01', pe: '2027-03-26', as: '2027-03-08', f: ['2027-03-08', '2027-04-02'], ms: '試作', crit: 1 },
    { key: 'PRT-04', name: '試作組立', who: '高橋', st: '未対応', eh: 24, ps: '2027-03-27', pe: '2027-03-31', ms: '試作', crit: 1, pre: 'PRT-03' },
    { key: 'PRT-05', name: '部材手配', who: '伊藤', st: '未対応', eh: 8, ps: '2027-03-08', pe: '2027-03-20', f: ['2027-03-15', '2027-03-27'], ms: '試作' },
    { g: '量産試作' },
    { key: 'PRT-10', name: '金型設計', who: '渡辺', st: '処理中', eh: 60, ah: 12, ps: '2027-03-10', pe: '2027-04-10', as: '2027-03-10', f: ['2027-03-10', '2027-04-10'], ms: '量産試作' },
    { key: 'PRT-11', name: '量産用ファーム', who: '鈴木', st: '未対応', eh: 56, ps: '2027-04-01', pe: '2027-04-24', ms: '量産試作', pre: 'PRT-03', crit: 1 },
    { key: 'PRT-12', name: '量産試作組立', who: '高橋', st: '未対応', eh: 24, ps: '2027-04-26', pe: '2027-05-01', ms: '量産試作', crit: 1, pre: 'PRT-11' },
  ]
  // 所属マイルストーンの期日を越えた部分の斜線
  const over = () => '' ; const _over = (a, b, ms, top, h) => D(b) > D(MS[ms]) ? `<div class="over" style="left:${x(MS[ms]) + ppd}px;top:${top}px;height:${h}px;width:${(D(b) - D(MS[ms])) * ppd}px"></div>` : ''
  // 行ごとのMS線：所属MSの線は濃く、他のMSの線は薄く
  const msl = mine => Object.entries(MS).map(([n, d]) => `<div class="msline" style="left:${x(d) + ppd}px"></div>`).join('')
  const C2 = [['', 32], ['キー', 66], ['件名', 210], ['担当', 52], ['状態', 78], ['工数h', 56]]
  const tblW = C2.reduce((a, c) => a + c[1], 0)
  let rows = '', y = 0, pos = {}
  for (const r of R) {
    if (r.g) {
      const d = MS[r.g]
      // 配下の見込みの最も遅い日を ◇ で（文字は出さない）
      const last = R.filter(t => t.ms === r.g && t.f).map(t => D(t.f[1])).reduce((a, b) => Math.max(a, b), 0)
      const fx = (last - origin) * ppd
      rows += `<div class="rw grp" style="height:${GH}px"><div class="cols" style="width:${tblW}px"><div class="c" style="width:32px;text-align:center"><i class="ti ti-chevron-down" style="color:var(--tx3)"></i></div><div class="c" style="font-weight:600"><span style="color:var(--ms)">◆</span>&nbsp; ${r.g}<span style="color:var(--tx3);font-weight:400">&nbsp; 期日 ${fmt(D(d))}</span></div></div>
        <div class="tl" style="width:${tw}px">${ax.bg}${msl(r.g)}
          ${false ? `<div class="slip" style="left:${x(d) + ppd / 2 + 6}px;width:${fx - x(d) - 4}px"></div>` : ''}
          <div class="dia" style="left:${x(d) + 1}px;top:11px"></div>
          ${false ? `<div class="dia hollow" style="left:${fx + 1}px;top:11px"></div>` : ''}${ax.today}</div></div>`
      y += GH; continue
    }
    const late = r.ae && D(r.ae) > D(r.pe)
    let bars = `<div class="b p" style="left:${x(r.ps)}px;width:${w(r.ps, r.pe)}px;top:8px"></div>` + over(r.ps, r.pe, r.ms, 8, 7)
    if (r.as) {
      const end = r.ae || T0
      bars += `<div class="b a ${late ? 'late' : ''} ${r.ae ? '' : 'run'}" style="left:${x(r.as)}px;width:${w(r.as, end)}px;top:19px"></div>`
    }
    if (r.f) {
      // 見込み：実績の続き（未着手は見込み開始から）を点線で
      const fs = r.as ? D(T0) + 1 : D(r.f[0])
      const L = (fs - origin) * ppd, W = (D(r.f[1]) - fs + 1) * ppd
      bars += `<div class="fc" style="left:${L}px;width:${W}px;top:18px"></div>` + over(r.f[0], r.f[1], r.ms, 18, 9)
      if (false) bars += `<div class="critrun" style="left:${x(r.as) - 2}px;width:${w(r.as, T0) + 2}px;top:17px"></div>`
    }
    pos[r.key] = { y, fs: r.f ? x(r.f[0]) : x(r.ps), fe: r.f ? x(r.f[1]) + ppd : x(r.pe) + ppd }
    const two = `<span class="two"><span>${r.eh}</span><span class="${r.ah > r.eh ? 'bad' : ''}">${r.ah ?? '&nbsp;'}</span></span>`
    const vals = ['<span class="ck"></span>', `<span class="key">${r.key}</span>`, r.name, `<span class="nm">${r.who}</span>`, `<span class="st" style="background:${STATUS[r.st][0]};color:${STATUS[r.st][1]}">${r.st}</span>`, two]
    rows += `<div class="rw" style="height:${RH}px"><div class="cols">${vals.map((v, i) => `<div class="c" style="width:${C2[i][1]}px;${i === 0 ? 'text-align:center' : ''}">${v}</div>`).join('')}</div>
      <div class="tl" style="width:${tw}px">${ax.bg}${msl(r.ms)}${bars}${ax.today}</div></div>`
    y += RH
  }
  // 先行→後続の矢印（見込みを決めている経路は濃く）
  let deps = ''
  for (const r of R.filter(r => r.pre)) {
    const a = pos[r.pre], b = pos[r.key], hot = false
    const x1 = tblW + a.fe, y1 = a.y + 22, x2 = tblW + b.fs, y2 = b.y + 22
    deps += `<path d="M${x1} ${y1} h5 V${y2 - 9} H${x2 - 7} V${y2} H${x2 - 2}" fill="none" stroke="${hot ? '#1F1F1E' : '#8A97AD'}" stroke-width="${hot ? 1.8 : 1.2}" marker-end="url(#${hot ? 'ahh' : 'ahc'})"/>`
  }
  const dep = `<svg class="dep" width="10" height="10" style="top:44px"><defs>
    <marker id="ahc" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto"><path d="M0,0 L7,3.5 L0,7 z" fill="#8A97AD"/></marker>
    <marker id="ahh" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto"><path d="M0,0 L7,3.5 L0,7 z" fill="#1F1F1E"/></marker></defs>${deps}</svg>`
  const extra = `<div class="seg"><b>日</b><b class="on">週</b><b>月</b><b>四半期</b></div>
    <div class="seg"><b class="on">2段</b><b>重ね</b></div>
    <div class="field"><i class="ti ti-calendar"></i>起点 <b>2027/02/15</b></div>
    <span class="btn icon"><i class="ti ti-refresh"></i></span><span class="btn"><i class="ti ti-download"></i>出力</span>
    <span class="btn pri"><i class="ti ti-plus"></i>課題を追加</span>`
  $main.innerHTML = topbar('新製品開発', 'ガント', extra) + `
    <div class="bar2">
      <span class="chip">マイルストーン <b>試作, 量産試作</b><i class="ti ti-x"></i></span>
      <span class="chip add"><i class="ti ti-plus"></i>条件</span>
      <div class="sp"></div>
      <div class="seg"><b class="on">見込みを表示</b><b>予定と実績のみ</b></div>
    </div>
    <div class="grid">
      <div class="hd"><div class="cols">${C2.map(c => `<div class="c" style="width:${c[1]}px">${c[0]}</div>`).join('')}</div><div class="tl" style="width:${tw}px;height:44px">${ax.hd}</div></div>
      ${rows}${dep}
    </div>
    <div class="legend">
      <span><i class="lg" style="background:var(--plan)"></i>予定</span>
      <span><i class="lg" style="background:var(--act)"></i>実績</span>
      <span><i class="lg fcl"></i>見込み</span>
      <span><span style="color:var(--ms)">◆</span>マイルストーン</span>
    </div>`
}

// ───────── 区切り6：Backlog接続まわりの状態 ─────────
// ガントの本体（表＋時間軸の行）を差し替える。ヘッダ・ツールバー・凡例はそのまま
function ganttBody(html) {
  const g = $main.querySelector('.grid')
  ;[...g.children].forEach(c => { if (!c.classList.contains('hd')) c.remove() })
  g.insertAdjacentHTML('beforeend', html)
}
const tblWidth = () => $main.querySelector('.hd .cols').getBoundingClientRect().width

// 読み込み中：行の形だけ灰色で出す（スケルトン）
function loading() {
  gantt({ state: true })
  const W = tblWidth(), wid = [[0, 0, 140, 0, 0, 0], [14, 44, 96, 34, 58, 30], [14, 44, 120, 34, 58, 30], [14, 44, 84, 34, 58, 30], [14, 44, 110, 34, 58, 30]]
  const bars = [[0, 0], [10, 140], [26, 60], [40, 90], [12, 70], [0, 0], [118, 200], [118, 90], [170, 100], [210, 120], [250, 230]]
  let html = ''
  for (let k = 0; k < 14; k++) {
    const grp = k % 6 === 0, w = wid[grp ? 0 : 1 + (k % 4)], b = bars[k % bars.length]
    const cells = COLS.map(([, cw], i) => `<div class="c" style="width:${cw}px;display:flex;align-items:center">${w[i] ? `<i class="sk" style="width:${Math.min(w[i], cw - 16)}px"></i>` : ''}</div>`).join('')
    html += `<div class="rw ${grp ? 'grp' : ''}"><div class="cols">${cells}</div><div class="tl" style="flex:1">${!grp && b[1] ? `<i class="sk" style="position:absolute;left:${b[0] + 60}px;top:12px;width:${b[1]}px;height:8px"></i>` : ''}</div></div>`
  }
  ganttBody(html)
  $main.querySelector('.top .btn.icon .ti-refresh')?.classList.add('spin')
}

// データ0件：条件に合う課題がない
function empty() {
  gantt({ state: true })
  ganttBody(`<div class="blank"><i class="ti ti-filter-off"></i><b>条件に合う課題はありません</b>
    <span>このプロジェクトには課題が 42件 あります。条件をゆるめると表示されます。</span>
    <span class="btn"><i class="ti ti-x"></i>条件をすべて外す</span></div>`)
}

// 通信エラー：前回取得した内容は残したまま、上に帯を出す
function netError() {
  gantt({ state: true })
  $main.querySelector('.bar2').insertAdjacentHTML('afterend', `<div class="banner"><i class="ti ti-wifi-off"></i>
    <span><b>Backlogに接続できません</b>　ネットワークを確認してください。表示中の内容は 10:42 に取得したものです（編集はできません）</span>
    <div class="sp"></div><span class="btn"><i class="ti ti-refresh"></i>再試行</span></div>`)
  $main.querySelector('.grid').classList.add('stale')
}

// 認証エラー：APIキーが使えないので、画面の代わりに案内だけ出す
function authError() {
  gantt({ state: true })
  ;[...$main.children].forEach(c => { if (!c.classList.contains('top')) c.remove() })
  $main.querySelectorAll('.top .btn, .top .seg, .top .field').forEach(b => b.remove())
  $main.insertAdjacentHTML('beforeend', `<div class="blank" style="flex:1"><i class="ti ti-key-off" style="color:var(--late)"></i><b>APIキーが使えません</b>
    <span>example.backlog.jp から「認証に失敗しました」と返されました。<br>キーが削除されたか、持ち主のアカウントが停止されている可能性があります。</span>
    <span class="btn pri"><i class="ti ti-settings"></i>設定を開く</span></div>`)
}

// 保存中：動かした直後。画面は先に新しい日付で描き、右下で進み具合を出す
function saving() {
  gantt({ state: true })
  $main.insertAdjacentHTML('beforeend', `<div class="toast"><span class="spin-c"></span>保存中… <span style="color:var(--tx2);font-variant-numeric:tabular-nums">4件中 2件</span></div>`)
  // セルの直接編集を保存しているところ（状態セルの右に小さな丸）
  const r = [...$main.querySelectorAll('.rw')].find(e => e.textContent.includes('KAN-14'))
  const c = r.querySelectorAll('.c')[4]
  c.style.cssText += ';position:relative;overflow:visible'
  c.insertAdjacentHTML('beforeend', '<span class="spin-c sm" style="position:absolute;right:-4px;top:10px"></span>')
}

// 保存失敗：失敗した分は元の日付に戻し、何が失敗したかを残す（自動では消えない）
function saveFailed() {
  gantt({ state: true })
  const r = [...$main.querySelectorAll('.rw')].find(e => e.textContent.includes('KAN-23'))
  r.classList.add('fail')
  $main.insertAdjacentHTML('beforeend', `<div class="toast err"><span class="ngc"><i class="ti ti-exclamation-mark"></i></span>
    <div><b>4件中 1件を保存できませんでした</b><div class="fl"><span class="key">KAN-23</span> 在庫API設計<em>権限がありません</em></div><div class="sub">保存できなかった課題は元の日付に戻しました</div></div>
    <div class="acts"><a>再試行</a><a class="dim">閉じる</a></div></div>`)
}

// 初回起動：まだスペースがない
function setup() {
  document.querySelectorAll('.side .sec, .side .nav').forEach(e => e.remove())
  document.querySelector('.side .me').innerHTML = '<i class="ti ti-settings" style="margin-left:auto"></i>'
  document.querySelector('.side .brand').insertAdjacentHTML('afterend', '<div class="sec" style="padding-top:4px">プロジェクト</div><div class="none">接続するとここに出ます</div>')
  $main.innerHTML = `<div class="setup"><div class="card">
    <span class="logo big"></span>
    <h3>Backlogに接続</h3>
    <p class="s">スペースのURLと、自分のAPIキーを入れてください。<br>APIキーはこのPCの中に暗号化して保存します。</p>
    <label>スペースのURL</label><div class="inp"><span class="pre">https://</span><b>example.backlog.jp</b></div>
    <label>APIキー <a>APIキーの発行方法</a></label><div class="inp on"><b>••••••••••••••••••••••••••••••••</b><i class="ti ti-eye"></i></div>
    <span class="btn pri wide">接続する</span>
    <p class="note">Backlogの「個人設定 → API」で発行できます。キーの権限は持ち主と同じです。</p>
  </div></div>`
}

// 設定画面：スペース・対象プロジェクト・カスタム属性の対応付け
function settings() {
  document.querySelector('.side .me .ti-settings').classList.add('on')
  const pj = [['基幹刷新', 'KAN', '#7FB4FF', 1, 8], ['販売管理', 'SAL', '#7DDBB1', 1, 6], ['モバイル対応', 'MOB', '#E9B872', 1, 5], ['人事評価', 'HRE', '#C39BF5', 1, 4], ['社内ポータル', 'PTL', '#B9B7B0', 0, 12], ['旧基幹保守', 'OLD', '#B9B7B0', 0, 3]]
  const sel = (v, bad) => `<span class="dd ${bad ? 'bad' : ''}">${v}<i class="ti ti-chevron-down"></i></span>`
  $main.innerHTML = `<div class="top"><div class="crumb">設定</div></div><div class="set">
    <section><h4>スペース</h4>
      <div class="sp1"><span class="av">e</span><div><b>example.backlog.jp</b><small>APIキーの持ち主：青木　<span class="okd"></span>接続できています</small></div>
        <span class="btn">APIキーを変更</span><span class="btn icon"><i class="ti ti-trash"></i></span></div>
      <a class="addl"><i class="ti ti-plus"></i>スペースを追加</a>
    </section>
    <section><h4>表示するプロジェクト</h4><p class="s">チェックしたプロジェクトが左のメニューとメンバー画面に出ます。自分が参加しているものだけが一覧にあります。</p>
      <div class="pjl">${pj.map(([n, k, c, on, m]) => `<div class="o"><span class="ck ${on ? 'on' : ''}"></span><span class="dot" style="background:${c}"></span>${n}<em>${k}</em><small>${m}人</small></div>`).join('')}</div>
    </section>
    <section><h4>カスタム属性の対応付け</h4><p class="s">実績と先行課題をしまう属性です。同じ名前の属性があれば自動で選びます。</p>
      <table class="map"><tr><th>プロジェクト</th><th>実績開始日（日付）</th><th>実績終了日（日付）</th><th>先行課題（文字列）</th></tr>
      ${pj.filter(p => p[3]).map(([n, k, c]) => `<tr><td><span class="dot" style="background:${c}"></span>${n}</td>${k === 'HRE' ? `<td>${sel('実績開始日')}</td><td>${sel('実績終了日')}</td><td>${sel('なし', 1)}</td>` : `<td>${sel('実績開始日')}</td><td>${sel('実績終了日')}</td><td>${sel('先行課題')}</td>`}</tr>`).join('')}
      </table>
      <div class="warn"><i class="ti ti-alert-triangle"></i><span>人事評価に「先行課題」の属性がありません。先行・後続の矢印は表示も編集もできません。<a>属性の追加手順</a></span></div>
    </section>
    <p class="ver">Backlog PM 0.1.0　·　設定は変えるとすぐ保存されます</p>
  </div>`
}

// ───────── 区切り7：出力 ─────────
// 出力ボタンの位置（ポップやトーストを出す基準）
function outBtn() {
  const b = [...$main.querySelectorAll('.top .btn')].find(e => e.textContent.includes('出力'))
  b.classList.add('on')
  const r = b.getBoundingClientRect(), m = $main.getBoundingClientRect()
  return { right: m.right - r.right, top: r.bottom - m.top + 6 }
}

// 出力メニュー：HTML（共有用）と Excel（報告用）
function exportMenu() {
  gantt({ state: true })
  const p = outBtn()
  $main.insertAdjacentHTML('beforeend', `<div class="pop outm" style="right:${p.right}px;top:${p.top}px">
    <div class="o on"><i class="ti ti-file-type-html"></i><div><b>HTML</b><small>今の表示のまま1ファイルに。ブラウザで見られます</small></div></div>
    <div class="o"><i class="ti ti-file-spreadsheet"></i><div><b>Excel…</b><small>報告用の形式（日付のガント付き）</small></div></div>
  </div>`)
}

// Excelに出力：足す列を選ぶ
function exportExcel() {
  gantt({ state: true })
  outBtn()
  const ck = (on, t) => `<span class="cb"><span class="ck ${on ? 'on' : ''}"></span>${t}</span>`
  $main.insertAdjacentHTML('beforeend', `<div class="scrim"><div class="dlg xl">
    <h3>Excelに出力</h3>
    <p class="s">報告用の形式で出力します。キー・親子・親課題キー・種別・件名・カテゴリー・状態と、日付のガントです。</p>
    <div class="row"><label>対象</label><span>今の表示条件の課題 <b>12件</b>（開始日順）</span></div>
    <div class="row"><label>期間</label><span>2026/11/30 〜 2027/01/22<span style="color:var(--tx3)">　（課題の予定に合わせます）</span></span></div>
    <div class="row atop"><label>足す列</label><div class="cks">
      ${ck(1, '担当者')}${ck(1, '予定開始・予定終了')}${ck(0, '実績開始・実績終了')}${ck(0, '差異（営業日）')}
    </div></div>
    <p class="hint">足した列は「状態」の右に入ります。選んだ列は次回も使います。</p>
    <div class="ft"><span class="btn">キャンセル</span><span class="btn pri">保存先を選んで出力</span></div>
  </div></div>`)
}

// 出力できた
function exportDone() {
  gantt({ state: true })
  $main.insertAdjacentHTML('beforeend', `<div class="toast"><span class="okc"><i class="ti ti-check"></i></span>
    <span>基幹刷新_ガント_20261205.xlsx を保存しました</span><a>開く</a><a class="dim">フォルダを表示</a></div>`)
}

// 出力したHTML：ブラウザで開いたところ。左メニュー・操作ボタンはなく、表示条件と取得時刻を見出しに出す
function exportHtml() {
  document.body.classList.add('rail', 'snap')
  gantt({ state: true, wide: true })
  $main.querySelector('.top').outerHTML = `<div class="snaphd">
    <div><h1><span class="dot" style="background:#7FB4FF"></span>基幹刷新 <span>ガント</span></h1>
    <p>example.backlog.jp　·　2026/12/05 10:42 にBacklogから取得　·　Backlog PM 0.1.0 で出力</p></div>
    <div class="sp"></div><div class="cond">条件　<b>状態：完了以外</b>　<b>担当者：佐藤・田中・鈴木・高橋</b>　表示：週</div></div>`
  $main.querySelector('.bar2')?.remove()
  // 動かす操作のための部品は出さない（ミニマップ・チェック・選択・列メニュー・たたむボタン）
  $main.querySelectorAll('.mini, .hd .fold, .colbtn').forEach(e => e.remove())
  $main.querySelectorAll('.rw.sel').forEach(e => e.classList.remove('sel'))
  $main.querySelectorAll('.rw .cols > .c:first-child, .hd .cols > .c:first-child').forEach(e => { e.innerHTML = '' })
}

// Excelの中身：既存の報告用の形式（Excelで開いたところを再現）
function exportSheet() {
  document.body.classList.add('rail', 'snap')
  const days = [], o = D('2026-11-30')
  for (let i = 0; i < 40; i++) days.push(o + i)
  const rows = ROWS.filter(r => !r.g).map(r => ({ ...r }))
  // 親：子を持つ課題の直前の親
  let par = null
  for (const r of rows) { if (r.parent) par = r.key; r.pk = r.c ? par : '' }
  rows.sort((a, b) => D(a.ps) - D(b.ps) || D(a.pe) - D(b.pe))
  const W = [143, 83, 150, 88, 300, 107, 93], letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
  const colL = i => i < 26 ? letters[i] : letters[Math.floor(i / 26) - 1] + letters[i % 26]
  const hol = n => dow(n) === 0 || dow(n) === 6 || HOLIDAYS.includes(fmt2(n))
  const dayW = 22
  const gcols = days.map((n, i) => `<td class="dc ${hol(n) ? 'wk' : ''}" style="width:${dayW}px"></td>`)
  let html = `<div class="xlbar"><i class="ti ti-file-spreadsheet"></i>基幹刷新_ガント_20261205.xlsx<span>— Excelで開いたところ</span></div>
  <div class="xlwrap"><table class="xl"><colgroup><col style="width:34px">${W.map(w => `<col style="width:${w}px">`).join('')}${days.map(() => `<col style="width:${dayW}px">`).join('')}</colgroup>
  <tr class="lt"><td></td>${[...W, ...days].map((_, i) => `<td>${colL(i)}</td>`).join('')}</tr>
  <tr><td class="rn">1</td><td colspan="7" rowspan="3" class="ttl">基幹刷新 ( 2026/11/30 - 2027/01/22 )</td>${days.map((n, i) => `<td class="mo">${(i === 0 && new Date((n + 5) * 864e5).getUTCMonth() === new Date(n * 864e5).getUTCMonth()) || new Date(n * 864e5).getUTCDate() === 1 ? `<span>${new Date(n * 864e5).getUTCFullYear()}/${new Date(n * 864e5).getUTCMonth() + 1}</span>` : ''}</td>`).join('')}</tr>
  <tr><td class="rn">2</td>${days.map(n => `<td class="dn ${hol(n) ? 'wk' : ''}">${new Date(n * 864e5).getUTCDate()}</td>`).join('')}</tr>
  <tr><td class="rn">3</td>${days.map(n => `<td class="dn ${hol(n) ? 'wk' : ''}">${'日月火水木金土'[dow(n)]}</td>`).join('')}</tr>
  <tr class="xh"><td class="rn">4</td>${['キー', '親子', '親課題キー', '種別', '件名', 'カテゴリー', '状態'].map(t => `<td>${t}</td>`).join('')}${days.map(n => `<td class="${hol(n) ? 'wk' : ''}"></td>`).join('')}</tr>`
  rows.forEach((r, i) => {
    const ex = EXTRA[r.key]
    html += `<tr><td class="rn">${i + 5}</td><td>${r.key}</td><td>${r.c ? '子' : '親'}</td><td>${r.pk || ''}</td><td>${ex[0]}</td><td>${r.name}</td><td>${ex[1]}</td><td>${r.st}</td>${days.map(n => `<td class="dc ${n >= D(r.ps) && n <= D(r.pe) ? 'bar' : hol(n) ? 'wk' : ''}"></td>`).join('')}</tr>`
  })
  for (let i = rows.length; i < 18; i++) html += `<tr class="xb"><td class="rn">${i + 5}</td>${[...W, ...days].map(() => '<td></td>').join('')}</tr>`
  html += '</table></div><div class="xltabs"><span class="on">ガント</span></div>'
  $main.innerHTML = html
}

// ───────── 区切り8：編集（モックで合意してから実装する） ─────────
const at = el => { const r = el.getBoundingClientRect(), m = $main.getBoundingClientRect(); return { l: r.left - m.left, t: r.top - m.top, r: r.right - m.left, b: r.bottom - m.top, w: r.width, h: r.height } }
const rowOf = key => [...$main.querySelectorAll('.gbody .rw, .grid .rw')].find(r => r.querySelector('.key')?.textContent === key)
const cellOf = (key, i) => rowOf(key).querySelectorAll('.cols .c')[i]
const stl = s => `<span class="st" style="background:${STATUS[s][0]};color:${STATUS[s][1]}">${s}</span>`
const cur = '<i class="ti ti-check cur"></i>'
const PEOPLE = [['佐藤', '佐藤 健'], ['田中', '田中 翔'], ['鈴木', '鈴木 美咲'], ['高橋', '高橋 由衣']]

// セルの直接編集：状態のセルを押すと、その下に選択肢
function editCell() {
  gantt({ state: true })
  const c = cellOf('KAN-12', 4)
  c.classList.add('edit')
  const p = at(c)
  $main.insertAdjacentHTML('beforeend', `<div class="pop" style="left:${p.l - 6}px;top:${p.b + 4}px;width:150px">
    ${['未対応', '処理中', '処理済み', '完了'].map(s => `<div class="o ${s === '処理中' ? 'on' : ''}">${stl(s)}${s === '処理中' ? '<i class="ti ti-check" style="margin-left:auto"></i>' : ''}</div>`).join('')}
  </div>`)
}

// 工数のセル：押すとその場で入力（上段＝予定、下段＝実績）。Enterで保存、Escでやめる
function editHours() {
  gantt({ state: true })
  const c = cellOf('KAN-13', 5)
  c.classList.add('edit')
  c.innerHTML = '<span class="two"><input value="16"><input value="4" style="border-bottom:1px solid var(--accent)"></span>'
  const p = at(c)
  $main.insertAdjacentHTML('beforeend', `<div class="dragpill" style="left:${p.r + 8}px;top:${p.t + 2}px;padding:5px 9px;font-size:11.5px"><span>上段 予定 ／ 下段 実績（h）</span><span class="dim">Enter 保存　Esc やめる</span></div>`)
}

// 選択中の操作バーから担当者を選ぶ（3件まとめて変える）
function bulkPick() {
  gantt()
  $main.querySelector('.toast')?.remove()
  const a = [...$main.querySelectorAll('.actionbar a')][0]
  a.classList.add('hi')
  const p = at(a)
  $main.insertAdjacentHTML('beforeend', `<div class="pop" style="left:${p.l - 6}px;top:${p.t - 214}px;width:190px">
    <input value="" placeholder="担当者を検索（3件）">
    ${PEOPLE.map(([s, n], i) => `<div class="o ${i === 1 ? 'on' : ''}"><span class="nm">${s}</span>${n}</div>`).join('')}
    <div class="o" style="color:var(--tx3)"><i class="ti ti-user-off"></i>未割当</div>
  </div>`)
}

// 行の右クリック：Backlogで開く・担当者・状態・マイルストーン・親課題・先行課題（選択中なら全件が対象）
function rowMenu() {
  gantt({ state: true })
  const r = rowOf('KAN-21')
  r.classList.add('hov')
  const nc = r.querySelectorAll('.cols .c')[2]
  nc.style.position = 'relative'
  nc.insertAdjacentHTML('beforeend', '<i class="ti ti-external-link opn" title="Backlogで開く"></i>')
  const p = at(nc)
  const L = p.l + 120, T = p.t + 20
  $main.insertAdjacentHTML('beforeend', `<div class="colmenu" style="left:${L}px;top:${T}px;width:214px">
    <div class="t">KAN-21 認証API設計</div>
    <div class="o"><i class="ti ti-external-link"></i>Backlogで開く</div>
    <div class="sep"></div>
    <div class="o"><i class="ti ti-user"></i>担当者<i class="ti ti-chevron-right sub"></i></div>
    <div class="o"><i class="ti ti-circle-dashed"></i>状態<i class="ti ti-chevron-right sub"></i></div>
    <div class="o on"><i class="ti ti-flag"></i>マイルストーン<i class="ti ti-chevron-right sub"></i></div>
    <div class="o"><i class="ti ti-hierarchy-2"></i>親課題<i class="ti ti-chevron-right sub"></i></div>
    <div class="o"><i class="ti ti-arrow-ramp-right"></i>先行課題を編集…</div>
    <div class="sep"></div>
    <div class="o"><i class="ti ti-arrow-bar-up"></i>親から外す</div>
  </div>
  <div class="pop" style="left:${L + 214 - 2}px;top:${T + 106}px;width:206px">
    <div class="o"><span class="ms">◆</span>基本設計完了<em>12/11</em></div>
    <div class="o on"><span class="ms">◆</span>詳細設計完了<em>12/25</em><i class="ti ti-check"></i></div>
    <div class="o"><span class="ms">◆</span>実装完了<em>1/22</em></div>
    <div class="o"><span class="ms">◆</span>結合テスト完了<em>3/31</em></div>
    <div class="o"><span class="ms">◆</span>本番移行<em>6/30</em></div>
    <div class="o" style="color:var(--tx3)"><span style="color:var(--line2)">◇</span>マイルストーンなし</div>
  </div>`)
}

// 行のドラッグで親を付け替える（課題に重ねると子に、マイルストーンの見出しに重ねると移す）
function rowDrag() {
  gantt({ state: true })
  rowOf('KAN-24').classList.add('lift')
  const t = rowOf('KAN-20')
  t.classList.add('drop')
  const p = at(t.querySelectorAll('.cols .c')[2])
  $main.insertAdjacentHTML('beforeend', `
    <div class="rowghost" style="left:${p.l + 34}px;top:${p.t + 18}px"><span class="key">KAN-24</span>結合テスト計画<span class="nm">佐藤</span></div>
    <div class="cursor" style="left:${p.l + 60}px;top:${p.t + 34}px"><i class="ti ti-hand-grab"></i></div>
    <div class="dragpill" style="left:${p.l + 230}px;top:${p.t - 40}px"><b>KAN-20 API設計 の子にする</b><span class="dim">Esc やめる</span></div>`)
}

// 課題を追加（Backlogにすぐ作る）
function addIssue() {
  gantt({ state: true })
  const dd = (v, ph) => `<span class="dd">${ph ? `<span style="color:var(--tx3)">${v}</span>` : v}<i class="ti ti-chevron-down"></i></span>`
  $main.insertAdjacentHTML('beforeend', `<div class="scrim"><div class="dlg add">
    <h3>課題を追加</h3>
    <p class="s">基幹刷新（KAN）に追加します。Backlogにすぐ反映されます。</p>
    <div class="row"><label>件名<span class="req">*</span></label><div class="inp on"><b>帳票レイアウトのレビュー</b></div></div>
    <div class="row"><label>種別<span class="req">*</span></label><div class="pair">${dd('タスク')}<label style="color:var(--tx2)">優先度</label>${dd('中')}</div></div>
    <div class="row"><label>担当者</label>${dd('鈴木 美咲')}</div>
    <div class="row"><label>マイルストーン</label>${dd('<span style="color:var(--ms)">◆</span> 基本設計完了')}</div>
    <div class="row"><label>親課題</label>${dd('KAN-10 画面設計')}</div>
    <div class="row"><label>予定</label><div class="pair">${dd('2026/12/07')}<span style="color:var(--tx3)">〜</span>${dd('2026/12/09')}</div></div>
    <div class="row" style="padding-bottom:16px"><label>予定時間</label><div class="pair"><div class="inp" style="flex:none;width:90px"><b>8</b><span style="margin-left:auto;color:var(--tx3)">h</span></div></div></div>
    <div class="ft"><span class="btn">キャンセル</span><span class="btn pri">追加する</span></div>
  </div></div>`)
}

// 条件を足す：「＋条件」から項目を選び、横に選択肢（チェックで複数）
function condAdd() {
  gantt({ state: true })
  const b = $main.querySelector('.chip.add')
  b.style.background = 'var(--hover)'
  const p = at(b)
  $main.insertAdjacentHTML('beforeend', `<div class="colmenu" style="left:${p.l}px;top:${p.b + 6}px;width:188px">
    <div class="t">条件を足す</div>
    <div class="o"><i class="ti ti-user"></i>担当者<em>設定中</em></div>
    <div class="o"><i class="ti ti-circle-dashed"></i>状態<em>設定中</em></div>
    <div class="o on"><i class="ti ti-flag"></i>マイルストーン<i class="ti ti-chevron-right sub"></i></div>
    <div class="o"><i class="ti ti-tag"></i>種別<i class="ti ti-chevron-right sub"></i></div>
    <div class="o"><i class="ti ti-search"></i>キーワード<i class="ti ti-chevron-right sub"></i></div>
    <div class="sep"></div>
    <div class="o"><i class="ti ti-arrows-sort"></i>並べ替え<em>完了予定日 ↑</em></div>
  </div>
  <div class="colmenu pick" style="left:${p.l + 184}px;top:${p.b + 6 + 58}px;width:212px">
    <div class="t">マイルストーン（どれかに当たる）</div>
    <div class="o"><span class="ck on"></span><span class="ms">◆</span>基本設計完了</div>
    <div class="o"><span class="ck on"></span><span class="ms">◆</span>詳細設計完了</div>
    <div class="o"><span class="ck"></span><span class="ms">◆</span>実装完了</div>
    <div class="o"><span class="ck"></span><span class="ms">◆</span>結合テスト完了</div>
    <div class="o"><span class="ck"></span><span class="ms">◆</span>本番移行</div>
    <div class="o"><span class="ck"></span><span class="dim">マイルストーンなし</span></div>
  </div>`)
}

// 表示を保存：名前を付けて、今の条件・並び・列・表示単位をしまう
function saveView() {
  gantt({ state: true })
  const b = [...$main.querySelectorAll('.bar2 .btn')].find(e => e.textContent.includes('表示を保存'))
  b.classList.add('on')
  b.style.background = 'var(--hover)'
  const r = b.getBoundingClientRect(), m = $main.getBoundingClientRect()
  $main.insertAdjacentHTML('beforeend', `<div class="pop savev" style="right:${m.right - r.right}px;top:${r.bottom - m.top + 6}px">
    <h5>表示を保存</h5>
    <div class="inp on"><b>API設計の進み</b></div>
    <p>今の条件・並べ替え・列・表示単位を、左メニューの「保存した表示」に足します。同じ名前なら上書きします。</p>
    <div class="ft"><span class="btn">やめる</span><span class="btn pri">保存</span></div>
  </div>`)
}

// 先行課題の編集（Backlogの「先行課題」属性に保存）
function preds() {
  gantt({ state: true })
  $main.insertAdjacentHTML('beforeend', `<div class="scrim"><div class="dlg preds">
    <h3>KAN-21 認証API設計 の先行課題</h3>
    <p class="s">この課題より先に終わっている必要がある課題です。ガントに矢印で出ます。</p>
    <div class="prl">
      <div class="o"><span class="key">KAN-12</span><span>詳細画面設計</span><em>期限 12/08</em><i class="ti ti-x"></i></div>
      <div class="add"><div class="inp on"><b>DB</b><i class="ti ti-search" style="font-size:14px"></i></div>
        <div class="colmenu">
          <div class="o on"><span class="key">KAN-14</span>DB設計<em>期限 12/04</em></div>
          <div class="o"><span class="key">KAN-52</span><span>本番移行作業（DB切替）</span><em>期限 6/26</em></div>
        </div>
      </div>
      <div style="height:84px"></div>
    </div>
    <div class="ft"><span class="btn">キャンセル</span><span class="btn pri">保存</span></div>
  </div></div>`)
}

const screen = location.hash.slice(1) || 'gantt'
document.querySelectorAll('.nav a[data-s]').forEach(a => a.classList.toggle('on', a.dataset.s === screen.replace(/-(drag|cols|wide|full|ms|focus|allcols|nav|sq|person)$/, '').replace(/^(edit-cell|edit-hours|bulk-pick|row-menu|row-drag|add-issue|cond-add|save-view|preds)$/, 'gantt')))
;({ gantt: () => gantt(), 'gantt-drag': () => gantt({ dialog: true }), 'gantt-cols': () => gantt({ cols: true }), 'gantt-ms': msGantt, 'gantt-full': () => { document.body.classList.add('rail'); gantt({ wide: true, fold: true }) }, 'gantt-wide': () => { document.body.classList.add('rail'); gantt({ cols: false, wide: true }) }, 'gantt-allcols': () => { document.body.classList.add('rail'); gantt({ wide: true, allcols: true }) }, 'gantt-nav': () => gantt({ nav: true }), roadmap, masterplan, 'masterplan-all': masterplanAll, members, 'members-focus': () => members({ focus: true }), 'members-sq': () => membersSq(), 'members-person': () => membersSq({ person: '田中 翔' }), milestones, loading, empty, 'error-net': netError, 'error-auth': authError, saving, 'save-failed': saveFailed, setup, settings, 'export-menu': exportMenu, 'export-excel': exportExcel, 'export-done': exportDone, 'export-html': exportHtml, 'export-sheet': exportSheet, 'edit-cell': editCell, 'edit-hours': editHours, 'bulk-pick': bulkPick, 'row-menu': rowMenu, 'row-drag': rowDrag, 'add-issue': addIssue, 'cond-add': condAdd, 'save-view': saveView, preds })[screen]()
