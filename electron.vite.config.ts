import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import pkg from './package.json'

export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    plugins: [react()],
    // 設定画面に出す版
    define: { __APP_VERSION__: JSON.stringify(pkg.version) }
  }
})
