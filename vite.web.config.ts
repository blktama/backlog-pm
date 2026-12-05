// ブラウザ単体でUIを確認するための設定（デモモード専用。Backlog APIには接続できない）
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import pkg from './package.json'

export default defineConfig({
  root: 'src/renderer',
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  server: { port: 5199 }
})
