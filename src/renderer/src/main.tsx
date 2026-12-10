// 画面の起点。フォントとアイコンはアプリに同梱したものを使う（ネットから読み込まない）
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/noto-sans-jp'
import '@tabler/icons-webfont/dist/tabler-icons.min.css'
import './styles/theme.css'
import './styles/app.css'
import { App } from './App.tsx'

createRoot(document.getElementById('root')!).render(<App />)
