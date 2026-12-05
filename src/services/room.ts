import type { Db } from '../db/client'
import { findSessionByShareToken, listParticipants, type SessionWithProject } from '../db/sessions'
import type { CurrentUser } from '../env'
import { calculateStats } from '../lib/estimate'
import type { RoomState } from '../shared/room'

export type LoadedSession = SessionWithProject

export async function loadSession(db: Db, shareToken: string): Promise<LoadedSession | null> {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(shareToken)) return null
  return findSessionByShareToken(db, shareToken)
}

/** セッションのオーナー、またはセッションが属するプロジェクトのオーナーが操作できる */
export function canControlSession(session: LoadedSession, userId: string): boolean {
  return session.ownerId === userId || session.projectOwnerId === userId
}

export async function buildRoomState(db: Db, session: LoadedSession, user: CurrentUser): Promise<RoomState> {
  const rows = await listParticipants(db, session.id)
  const revealed = session.isRevealed
  const mine = rows.find((r) => r.userId === user.id)
  const now = Date.now()

  return {
    session: {
      name: session.name,
      shareToken: session.shareToken,
      status: session.status,
      isRevealed: revealed,
      finalEstimate: session.finalEstimate,
      project: session.projectId && session.projectName ? { id: session.projectId, name: session.projectName } : null,
    },
    participants: rows.map((r) => ({
      userId: r.userId,
      nickname: r.nickname,
      voted: r.value > 0,
      // 未公開の間は他人の値をサーバーから返さない
      value: revealed || r.userId === user.id ? (r.value > 0 ? r.value : null) : null,
      isMe: r.userId === user.id,
      isOwner: r.userId === session.ownerId,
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
      session.timerEndAt && session.timerDuration
        ? { endAt: session.timerEndAt, duration: session.timerDuration }
        : null,
    serverNow: now,
  }
}
