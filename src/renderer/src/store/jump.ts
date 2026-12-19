import { create } from 'zustand'

/** 別の画面（大線表など）から、ガントで見せたい課題。ガントが開いて課題が読み込めたら見える位置へ動かして消す（保存しない） */
export const useJump = create<{ to: { projectKey: string; key: string } | null; set: (to: { projectKey: string; key: string } | null) => void }>(set => ({
  to: null,
  set: to => set({ to })
}))
