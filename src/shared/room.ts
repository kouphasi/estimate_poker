import type { EstimateStats } from '../lib/estimate'

/** 見積もりルームの状態（API レスポンス / 初期データ） */
export type RoomParticipant = {
  userId: string
  nickname: string
  voted: boolean
  /** 公開前は自分以外 null */
  value: number | null
  isMe: boolean
  isOwner: boolean
}

export type RoomState = {
  session: {
    name: string | null
    shareToken: string
    status: 'ACTIVE' | 'FINALIZED'
    isRevealed: boolean
    finalEstimate: number | null
    project: { id: string; name: string } | null
  }
  participants: RoomParticipant[]
  /** 公開後のみ */
  stats: EstimateStats | null
  me: {
    userId: string
    nickname: string
    isGuest: boolean
    canControl: boolean
    value: number
  }
  timer: { endAt: number; duration: number } | null
  serverNow: number
}
