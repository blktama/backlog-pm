// 動かし方：Backlogにつなぐ（通常）か、デモデータで動かすか
// Electronの外（比較用の撮影・ブラウザ表示）と、--demo で起動したときはデモ

/** アプリ本体から開かれた（本体は ?app=1 を付けて開く） */
const APP = typeof location !== 'undefined' && new URLSearchParams(location.search).has('app')
const bridge = typeof window === 'undefined' ? undefined : window.bpm

export const DEMO = bridge ? bridge.demo : !APP

/** 本体から開いたのにBacklogとつなぐ部品が読み込めなかった（デモに切り替えず、エラーを出す） */
export const BROKEN = APP && !bridge

/** 撮影用に、デモのまま読み込み中・エラーなどの状態を再現する（?sim=loading など。デモのときだけ） */
export const SIM = DEMO && typeof location !== 'undefined' ? new URLSearchParams(location.search).get('sim') : null

/** Macで動いている（ショートカットはCtrlの代わりにCommandで受ける） */
export const MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)

/** ショートカットの修飾キー（WindowsはCtrl、MacはCommand）が押されているか */
export const modKey = (e: { ctrlKey: boolean; metaKey: boolean }): boolean => (MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)

/** 画面に出すショートカットの表記（例：Ctrl+B ／ ⌘B） */
export const keyLabel = (k: string): string => (MAC ? `⌘${k}` : `Ctrl+${k}`)
