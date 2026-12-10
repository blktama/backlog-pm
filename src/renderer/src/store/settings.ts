// Backlog接続の設定のうち、APIキー以外（表示するプロジェクト・カスタム属性の対応付け）。各自のPCに保存する
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { FieldMap } from '../lib/backlog.ts'
import { DEMO } from './mode.ts'

/** 表示するプロジェクト（オフラインでも左メニューを出せるよう名前も持つ） */
export interface PickedProject { id: number; key: string; name: string }

interface SettingsState {
  /** スペース（origin）ごとの表示するプロジェクト。未設定のスペースは参加している全プロジェクト */
  picked: Record<string, PickedProject[]>
  /** 'origin|プロジェクトID' ごとの対応付け。null は「なし」を選んだ */
  maps: Record<string, Partial<FieldMap>>
  /** 左メニューのプロジェクトの並び順（プロジェクトキー。ドラッグで並べ替えた順） */
  order: string[]
  setOrder: (keys: string[]) => void
  setPicked: (origin: string, list: PickedProject[]) => void
  setMap: (origin: string, projectId: number, field: keyof FieldMap, id: number | null) => void
  forget: (origin: string) => void
}

export const mapKey = (origin: string, projectId: number) => `${origin}|${projectId}`

export const useSettings = create<SettingsState>()(
  persist(
    set => ({
      picked: {},
      maps: {},
      order: [],
      setOrder: keys => set({ order: keys }),
      setPicked: (origin, list) => set(s => ({ picked: { ...s.picked, [origin]: list } })),
      setMap: (origin, projectId, field, id) =>
        set(s => {
          const k = mapKey(origin, projectId)
          return { maps: { ...s.maps, [k]: { ...s.maps[k], [field]: id } } }
        }),
      // スペースを外したら、そのスペースの設定も消す
      forget: origin =>
        set(s => ({
          picked: Object.fromEntries(Object.entries(s.picked).filter(([o]) => o !== origin)),
          maps: Object.fromEntries(Object.entries(s.maps).filter(([k]) => !k.startsWith(origin + '|')))
        }))
    }),
    { name: DEMO ? 'bpm-settings-demo' : 'bpm-settings', version: 1, migrate: () => ({}) as SettingsState }
  )
)
