# AGENTS.md — Backlog PM の開発メモ（AIエージェント・開発者向け）

Backlog を正本（データの置き場所）とする、プロジェクト管理の補助デスクトップアプリ。サーバーは無く、各自のPCで自分の Backlog APIキーを使って動く。

- 仕様の正本：`docs/仕様.md`（機能を足したり変えたりしたら、ここも直す）
- 見た目の正本：`mockups/`（実装前に合意した画面）
- 利用者向けの導入手順：`docs/導入手順.md`、英語版 `docs/getting-started.en.md`
- AI相談（ChatGPTプラン）：`docs/仕様.md` の「AI相談」。検討の経緯は `docs/AI連携の検討.md`

## 技術構成

- Electron 45 ＋ electron-vite、React 19、TypeScript、zustand（persist で localStorage に保存）
- ガントはライブラリを使わず自前（`src/renderer/src/views/GanttView.tsx` ほか）
- フォントと Tabler Icons は同梱

| 場所 | 中身 |
| --- | --- |
| `src/main/` | メインプロセス。Backlog との通信（`backlog.ts`）、ファイル保存（`files.ts`）、自動更新（`update.ts`） |
| `src/preload/` | 画面に公開する窓口（`window.bpm`） |
| `src/shared/` | main と画面で共有する型、書き込みの許可リスト（`writes.ts`） |
| `src/renderer/src/store/` | `data.ts`（Backlog から読んだデータ）、`settings.ts`（表示するプロジェクト・対応付け・左メニュー）、`ui.ts`（表示設定・保存した表示・人） |
| `src/renderer/src/views/` | 画面（ガント、大線表、メンバー、人、設定、最初の接続） |
| `src/renderer/src/lib/` | 計算・変換（テストは同じ場所の `*.test.ts`） |
| `src/renderer/src/demo/` | デモ用のデータ |

## 守ること（設計）

- **APIキーは画面側に渡さない。** main が OS の暗号化（safeStorage）で `userData/spaces.json` にしまい、通信も main が行う。キーを送る先は Backlog のドメイン（backlog.jp / backlog.com / backlogtool.com）の https だけ。
- **AI相談のトークンも画面側に渡さない。** `src/main/ai.ts` が safeStorage で `userData/ai.json` にしまい、送り先は auth.openai.com / api.openai.com だけ。AIには Backlog の APIキーも書き込みの手段も渡さない。AIの道具（`src/renderer/src/lib/ai/tools.ts`）は計算と提案だけで、反映は利用者の承認のあと、Backlogの最新の値を読み直してから今までの書き込み経路で行う。
- **Backlog への書き込みは許可リスト制。** `src/shared/writes.ts` の `patchAllowed` / `postAllowed` / `versionPostAllowed` を通ったものだけ、`src/main/index.ts` の IPC `bpm:api` が送る。新しい書き込みを足すときはここも足す。
- **予定と実績。** 予定は Backlog の開始日・期限日。実績はカスタム属性「実績開始日」「実績終了日」。先行課題はカスタム属性「先行課題」（文字列）。
- **API の使用回数を節約する。** Backlog には利用制限がある。プロジェクトを丸ごと読んで絞るのではなく、条件（担当者・状態など）を付けて問い合わせる。例：左メニューにないプロジェクト（登録外）の課題は、表示している人の担当分だけを、完了を除いて取る。
- **画面にKPIタイルや自動の「要対応」判定を置かない。** 判断材料（日程・事実）をそのまま見せ、良し悪しの判定は利用者に任せる。
- **新しい画面・見た目の変更は、先にモック（画面案）で合意してから作る。**
- 保存形式（zustand persist の `version`）を上げるときは `migrate` を書く。設定の書き出し・読み込み（`lib/backup.ts`）は版が合わないファイルを断るので、あわせて確かめる。

## コマンド

```bash
npm install
npm test            # node:test（src/renderer/src/lib/*.test.ts）
npm run typecheck   # tsc --noEmit
npm run dev         # Electron で開発起動
npm run web         # ブラウザでデモ（http://localhost:5199、Backlog に接続しない）
npm run dist:mac    # Mac 版（arm64 / x64 の zip）
npm run dist:win    # Windows 版（setup.exe と zip、Mac 上で作れる）
```

- 変更したら `npm test` と `npm run typecheck` を通す。
- 画面の変更は `npm run web` のデモで確かめる（HMR が効かないことがあるので、ページを読み込み直す）。

## リリースの流れ

1. `npm version X.Y.Z --no-git-tag-version` で版を上げてコミット。
2. `npm run dist:mac` と `npm run dist:win`。
3. `main` を push し、`vX.Y.Z` のタグを付けて push。
4. GitHub Releases に、次の4つを添付して公開する。アプリの自動更新は、最新リリースのこのファイル名を見る。
   - `BacklogPM-X.Y.Z-mac-arm64.zip`
   - `BacklogPM-X.Y.Z-mac-x64.zip`
   - `BacklogPM-X.Y.Z-win-x64-setup.exe`
   - `BacklogPM-X.Y.Z-win-x64.zip`
5. リリースノートは日本語で、「変わったこと」と「入れ方」を書く。

## 書き方

- 画面の文言、コードのコメント、コミットメッセージ、リリースノートは日本語。
- 画面の文言は短く、です・ます調。専門用語より、利用者がふだん使う言葉にする。
