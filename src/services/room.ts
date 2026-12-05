import { findSessionByShareToken, listParticipants, type SessionRow } from '../db/sessions'
import type { CurrentUser } from '../env'
import { calculateStats } from '../lib/estimate'
import type { RoomState } from '../shared/room'

export type LoadedSession = SessionRow & { project_name: string | null; project_owner_id: string | null }

export async function loadSession(db: D1Database, shareToken: string): Promise<LoadedSession | null> {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(shareToken)) return null
  return findSessionByShareToken(db, shareToken)
}

/** セッションのオーナー、またはセッションが属するプロジェクトのオーナーが操作できる */
export function canControlSession(session: LoadedSession, userId: string): boolean {
  return session.owner_id === userId || session.project_owner_id === userId
}

export async function buildRoomState(db: D1Database, session: LoadedSession, user: CurrentUser): Promise<RoomState> {
  const rows = await listParticipants(db, session.id)
  const revealed = session.is_revealed === 1
  const mine = rows.find((r) => r.user_id === user.id)
  const now = Date.now()

  return {
    session: {
      name: session.name,
      shareToken: session.share_token,
      status: session.status,
      isRevealed: revealed,
      finalEstimate: session.final_estimate,
      project: session.project_id && session.project_name ? { id: session.project_id, name: session.project_name } : null,
    },
    participants: rows.map((r) => ({
      userId: r.user_id,
      nickname: r.nickname,
      voted: r.value > 0,
      // 未公開の間は他人の値をサーバーから返さない
      value: revealed || r.user_id === user.id ? (r.value > 0 ? r.value : null) : null,
      isMe: r.user_id === user.id,
      isOwner: r.user_id === session.owner_id,
    })),
    stats: revealed ? calculateStats(rows.map((r) => r.value)) : null,
    me: {
      userId: user.id,
      nickname: user.nickname,
      isGuest: user.isGuest,
      canControl: canControlSession(session, user.id),
      value: mine?.value ?? 0,
    },
    timer:
      session.timer_end_at && session.timer_duration
        ? { endAt: session.timer_end_at, duration: session.timer_duration }
        : null,
    serverNow: now,
  }
}
