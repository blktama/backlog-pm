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
  /** 左メニューの区切り（ID→文字。文字は空でもよい）。並びは order の中に '~ID' で入れる */
  spacers: Record<string, string>
  /** 読み込んだ設定にあって、このPCでまだAPIキーを入れていないスペース */
  waiting: { origin: string; host: string }[]
  /** たたんだ区切り（区切りのID）。次の区切りの手前までのプロジェクトを隠す */
  folded: string[]
  toggleFold: (id: string) => void
  setOrder: (keys: string[]) => void
  /** 読み込み待ちのスペースを外す（使わないことにした） */
  dropWaiting: (origin: string) => void
  /** 区切りを足す（cur＝今の左メニューの並び、at＝入れる位置）。足した区切りのID */
  addSpacer: (cur: string[], at: number) => string
  setSpacerLabel: (id: string, label: string) => void
  removeSpacer: (id: string) => void
  setPicked: (origin: string, list: PickedProject[]) => void
  setMap: (origin: string, projectId: number, field: keyof FieldMap, id: number | null) => void
  forget: (origin: string) => void
}

export const mapKey = (origin: string, projectId: number) => `${origin}|${projectId}`

export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      picked: {},
      maps: {},
      order: [],
      spacers: {},
      waiting: [],
      folded: [],
      toggleFold: id => set(s => ({ folded: s.folded.includes(id) ? s.folded.filter(x => x !== id) : [...s.folded, id] })),
      setOrder: keys => set({ order: keys }),
      dropWaiting: origin => set(s => ({ waiting: s.waiting.filter(w => w.origin !== origin) })),
      addSpacer: (cur, at) => {
        const id = Date.now().toString(36)
        set(s => ({ spacers: { ...s.spacers, [id]: '' }, order: [...cur.slice(0, at), `~${id}`, ...cur.slice(at)] }))
        return id
      },
      setSpacerLabel: (id, label) => set(s => ({ spacers: { ...s.spacers, [id]: label.slice(0, 40) } })),
      removeSpacer: id =>
        set(s => ({ spacers: Object.fromEntries(Object.entries(s.spacers).filter(([k]) => k !== id)), order: s.order.filter(k => k !== `~${id}`), folded: s.folded.filter(x => x !== id) })),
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
