// 画面の起点。フォントとアイコンはアプリに同梱したものを使う（ネットから読み込まない）
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/noto-sans-jp'
import '@tabler/icons-webfont/dist/tabler-icons.min.css'
import './styles/theme.css'
import './styles/app.css'
import './styles/themes.css'
import { App } from './App.tsx'
import { UpdateNotice } from './components/UpdateNotice.tsx'
import { UiZoom } from './components/UiZoom.tsx'

createRoot(document.getElementById('root')!).render(
  <>
    <App />
    {/* 新しい版のお知らせは画面が切り替わっても消えないよう、外側に1つだけ置く */}
    <UpdateNotice />
    {/* 画面全体の拡大・縮小（Shift＋ホイール・⌘＋／⌘－／⌘0） */}
    <UiZoom />
  </>
)
