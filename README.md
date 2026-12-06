# Backlog PM

[日本語](#日本語) | [English](#english)

Backlog（ヌーラボのプロジェクト管理サービス）を正本にして、**予定と実績の比較・マイルストーン・メンバーの負荷**をガントで見るためのデスクトップアプリです（Windows／Mac）。

A desktop Gantt chart app for [Backlog](https://backlog.com/) (by Nulab) that shows **planned vs. actual schedules, milestones and team workload**, using Backlog itself as the single source of truth. Runs on Windows and macOS.

![ガント画面 / Gantt view](mockups/gantt.png)

> **非公式ツールです。** 株式会社ヌーラボおよびBacklogとは関係がなく、公式に提供・保証されたものではありません。BacklogのAPIを使ってデータを読み書きします。利用は自己責任でお願いします（作者は一切の責任を負いません）。
>
> **Unofficial tool.** Not affiliated with, endorsed by, or supported by Nulab Inc. or Backlog. It reads and writes your data through the Backlog API. Use at your own risk; the author accepts no liability.

ライセンス / License: [MIT](LICENSE)

---

## 日本語

### できること
- **プロジェクトのガント**：マイルストーン → 親課題 → 子課題のツリー表示。予定（開始日〜期限日）と実績（実績開始日〜実績終了日）を上下2段または重ねて表示
- **見込みバー**：実績の開始の遅れから、終わりそうな日を点線で表示
- **バーのドラッグで日程変更**：開始日・期限日をその場でBacklogに反映（取り消し可）。営業日単位でスナップ、土日・日本の祝日は網掛け
- **表の上で編集**：担当者・状態・マイルストーン・工数・親子・先行課題をセルや右クリック、行のドラッグで変更し、すぐBacklogに反映（取り消し可）。課題の追加も
- **条件の保存**：担当者・状態・マイルストーン・種別・キーワードで絞り込み、名前を付けて保存
- **メンバー画面**：複数プロジェクトをまたいだ負荷ヒートマップ（人×週）と、メンバー別ガント
- **出力**：表示中のガントをHTML（1ファイルで共有可）またはExcelで保存
- **複数スペース・複数プロジェクト**に対応。サーバー不要で、各自のPCで動きます
- 共有データはすべてBacklog側に置きます。PCに残るのはAPIキー（OSの暗号化機能で保存）と表示設定だけです

### はじめ方（概要）
詳しい手順は **[docs/導入手順.md](docs/導入手順.md)** にあります。

1. **Backlog側の準備（プロジェクトごとに1回）**：「プロジェクト設定 → カスタム属性」で次の3つを追加します
   | 名前（推奨） | 種類 |
   |---|---|
   | 実績開始日 | 日付 |
   | 実績終了日 | 日付 |
   | 先行課題 | 文字列 |
2. **APIキーの発行（1人1回）**：Backlog右上のアイコン →「個人設定」→「API」で発行
3. **アプリの入手**：[Releases](https://github.com/blktama/backlog-pm/releases) からOSに合うzipをダウンロードして展開
   - Windows：`BacklogPM-<版>-win-x64.zip` → `Backlog PM.exe`
   - Mac（Apple Silicon）：`BacklogPM-<版>-mac-arm64.zip`／Mac（Intel）：`-mac-x64.zip` → `Backlog PM.app`
   - 署名していないため、初回は警告が出ます（Windowsは「詳細情報 → 実行」、Macは「システム設定 → プライバシーとセキュリティ → このまま開く」）
4. **初期設定**：スペースのURL（例 `xxxx.backlog.jp`）とAPIキーを入れ、左のメニューから見たいプロジェクトを追加し、1で作ったカスタム属性を対応付けます

`--demo` を付けて起動すると、Backlogにつながずデモデータで試せます。

### 開発
```bash
npm install
npm run dev        # 開発用に起動
npm test           # テスト
npm run dist:win   # Windows向けzip
npm run dist:mac   # Mac向けzip（arm64／x64）
```
技術：Electron／React／TypeScript／electron-vite。仕様は [docs/仕様.md](docs/仕様.md)、画面のモックは [mockups/](mockups/)。
`scripts/fake-backlog.mjs` は手元だけで動く偽のBacklog APIです（動作確認用）。

---

## English

### Features
- **Project Gantt chart**: tree of milestones → parent issues → child issues. Shows planned dates (start date – due date) and actual dates (actual start – actual end) either in two rows or overlaid.
- **Forecast bars**: a dotted bar shows the likely finish date, based on how late the actual start was.
- **Drag bars to reschedule**: start and due dates are written back to Backlog immediately (with undo). Snaps to business days; weekends and Japanese public holidays are shaded.
- **Edit in place**: change assignee, status, milestone, hours, parent and predecessors from cells, the right-click menu or by dragging rows; changes are written to Backlog immediately (with undo). You can also add issues.
- **Saved views**: filter by assignee, status, milestone, issue type and keyword, and save the view under a name.
- **Members view**: cross-project workload heatmap (person × week) and a per-member Gantt chart.
- **Export**: save the current Gantt view as a self-contained HTML file or as an Excel workbook.
- Supports **multiple Backlog spaces and projects**. No server needed; each user runs it on their own PC.
- All shared data stays in Backlog. Only the API key (encrypted with the OS keychain / DPAPI) and view settings are stored locally.

### Getting started (summary)
The full guide is in **[docs/getting-started.en.md](docs/getting-started.en.md)** (Japanese: [docs/導入手順.md](docs/導入手順.md)).

1. **Prepare Backlog (once per project)**: in *Project Settings → Custom Fields*, add these three fields:
   | Name (suggested) | Type |
   |---|---|
   | 実績開始日 (Actual start) | Date |
   | 実績終了日 (Actual end) | Date |
   | 先行課題 (Predecessors) | Text (single line) |
2. **Issue an API key (once per user)**: in Backlog, click your avatar → *Personal Settings* → *API*.
3. **Download the app** from [Releases](https://github.com/blktama/backlog-pm/releases) and unzip it.
   - Windows: `BacklogPM-<version>-win-x64.zip` → run `Backlog PM.exe`
   - macOS (Apple Silicon): `BacklogPM-<version>-mac-arm64.zip`; macOS (Intel): `-mac-x64.zip` → open `Backlog PM.app`
   - The app is not code-signed, so the first launch shows a warning (Windows: *More info → Run anyway*; macOS: *System Settings → Privacy & Security → Open Anyway*).
4. **Initial setup**: enter your space URL (e.g. `xxxx.backlog.com`) and API key, add the projects you want to see from the left menu, and map the three custom fields from step 1.

Launch with `--demo` to try it with sample data, without connecting to Backlog.

The user interface is in Japanese.

### Development
```bash
npm install
npm run dev        # run in development mode
npm test           # unit tests
npm run dist:win   # build the Windows zip
npm run dist:mac   # build the macOS zips (arm64 / x64)
```
Built with Electron, React, TypeScript and electron-vite. Specification (Japanese): [docs/仕様.md](docs/仕様.md). UI mockups: [mockups/](mockups/).
`scripts/fake-backlog.mjs` is a local fake Backlog API server for testing.

Keywords: Backlog, Nulab, Gantt chart, plan vs actual, 予実管理, ガントチャート, project management, Electron
