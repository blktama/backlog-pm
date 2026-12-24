// AI相談の状態：接続の状態、プロジェクトごとの会話（メモリだけ。アプリを閉じると消える）、パネルの開閉・幅などの設定（保存する）
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { AiStatus } from '../../../shared/ai.ts'
import { newThread, type Thread } from '../lib/ai/session.ts'
import { DEMO } from './mode.ts'

export const AI_W_MIN = 300, AI_W_MAX = 720, AI_W = 380

interface AiPrefs {
  open: boolean
  width: number
  /** 1人あたりの週の稼働時間（未入力なら余裕は不明） */
  capacity: number | null
  /** メンバー別の週の稼働時間（兼務・時短など。未設定の人は capacity を使う） */
  memberCapacity: Record<string, number>
  /** 課題の件名もAIに送る（送らないときは課題キーだけ） */
  sendSummary: boolean
  setOpen: (v: boolean) => void
  setWidth: (w: number) => void
  setCapacity: (h: number | null) => void
  setMemberCapacity: (name: string, h: number | null) => void
  setSendSummary: (v: boolean) => void
}

export const useAiPrefs = create<AiPrefs>()(
  persist(
    set => ({
      open: false,
      width: AI_W,
      capacity: null,
      memberCapacity: {},
      sendSummary: true,
      setOpen: open => set({ open }),
      setWidth: w => set({ width: Math.round(Math.min(AI_W_MAX, Math.max(AI_W_MIN, w))) }),
      setCapacity: capacity => set({ capacity: capacity != null && Number.isFinite(capacity) && capacity > 0 ? Math.min(capacity, 168) : null }),
      setMemberCapacity: (name, h) => set(s => {
        const next = { ...(s.memberCapacity ?? {}) }
        if (h != null && Number.isFinite(h) && h > 0) next[name] = Math.min(h, 168)
        else delete next[name]
        return { memberCapacity: next }
      }),
      setSendSummary: sendSummary => set({ sendSummary })
    }),
    { name: DEMO ? 'bpm-ai-demo' : 'bpm-ai', version: 1 }
  )
)

/** その人の週の稼働時間（個別設定 → 共通設定 → null） */
export function capacityOf(prefs: Pick<AiPrefs, 'capacity' | 'memberCapacity'>, name: string): number | null {
  const m = prefs.memberCapacity?.[name]
  return m != null && Number.isFinite(m) && m > 0 ? m : prefs.capacity
}

interface AiState {
  status: AiStatus | null
  /** プロジェクト → 会話 */
  threads: Record<string, Thread>
  setStatus: (s: AiStatus | null) => void
  thread: (pk: string) => Thread
  put: (t: Thread) => void
  /** そのプロジェクトの会話を消して、新しく始める */
  reset: (pk: string) => void
}

export const useAi = create<AiState>((set, get) => ({
  status: null,
  threads: {},
  setStatus: status => set({ status }),
  thread: pk => get().threads[pk] ?? newThread(pk),
  put: t => set(s => ({ threads: { ...s.threads, [t.projectKey]: t } })),
  reset: pk => set(s => ({ threads: { ...s.threads, [pk]: newThread(pk) } }))
}))

/** 接続の状態を読み直す（Electronの外では使えない） */
export async function refreshAiStatus(): Promise<void> {
  const b = typeof window !== 'undefined' ? window.bpm : undefined
  if (!b?.ai) return
  try {
    useAi.getState().setStatus(await b.ai.status())
  } catch {
    // 古い版の本体など、窓口が無ければ使えないまま
  }
}
