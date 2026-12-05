// プリロードが公開する窓口（Electronの外＝比較用の撮影やブラウザ表示では無い）
import type { Bridge } from '../../shared/bridge'

declare global {
  /** アプリの版（package.json） */
  const __APP_VERSION__: string
  interface Window {
    bpm?: Bridge
  }
}
