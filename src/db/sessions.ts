import { newId, newShareToken } from '../lib/crypto'

export type SessionStatus = 'ACTIVE' | 'FINALIZED'

export type SessionRow = {
  id: string
  name: string | null
  share_token: string
  owner_id: string | null
  project_id: string | null
  is_revealed: number
  status: SessionStatus
  final_estimate: number | null
  timer_end_at: number | null
  timer_duration: number | null
  created_at: number
  updated_at: number
}

export type SessionSummary = SessionRow & {
  project_name: string | null
  participant_count: number
  voted_count: number
}

export type ParticipantRow = {
  user_id: string
  nickname: string
  value: number
  updated_at: number
}

/** セッションを作成し、作成者を参加者として登録する */
export async function createSession(
  db: D1Database,
  input: { name: string | null; ownerId: string; projectId: string | null },
): Promise<SessionRow> {
  const now = Date.now()
  const row: SessionRow = {
    id: newId(),
    name: input.name,
    share_token: newShareToken(),
    owner_id: input.ownerId,
    project_id: input.projectId,
    is_revealed: 0,
    status: 'ACTIVE',
    final_estimate: null,
    timer_end_at: null,
    timer_duration: null,
    created_at: now,
    updated_at: now,
  }
  await db.batch([
    db
      .prepare(
        `INSERT INTO estimation_sessions (id, name, share_token, owner_id, project_id, is_revealed, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 0, 'ACTIVE', ?, ?)`,
      )
      .bind(row.id, row.name, row.share_token, row.owner_id, row.project_id, now, now),
    db
      .prepare('INSERT INTO estimates (id, session_id, user_id, value, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)')
      .bind(newId(), row.id, input.ownerId, now, now),
  ])
  return row
}

export async function findSessionByShareToken(
  db: D1Database,
  shareToken: string,
): Promise<(SessionRow & { project_name: string | null; project_owner_id: string | null }) | null> {
  return db
    .prepare(
      `SELECT s.*, p.name AS project_name, p.owner_id AS project_owner_id
       FROM estimation_sessions s LEFT JOIN projects p ON p.id = s.project_id
       WHERE s.share_token = ?`,
    )
    .bind(shareToken)
    .first()
}

const SUMMARY_COLUMNS = `s.*, p.name AS project_name,
  (SELECT COUNT(*) FROM estimates e WHERE e.session_id = s.id) AS participant_count,
  (SELECT COUNT(*) FROM estimates e WHERE e.session_id = s.id AND e.value > 0) AS voted_count`

/** 自分が作成したセッション */
export async function listOwnedSessions(db: D1Database, userId: string, limit = 100): Promise<SessionSummary[]> {
  const { results } = await db
    .prepare(
      `SELECT ${SUMMARY_COLUMNS} FROM estimation_sessions s LEFT JOIN projects p ON p.id = s.project_id
       WHERE s.owner_id = ? ORDER BY s.created_at DESC LIMIT ?`,
    )
    .bind(userId, limit)
    .all<SessionSummary>()
  return results
}

/** 参加した（自分がオーナーではない）セッション */
export async function listJoinedSessions(db: D1Database, userId: string, limit = 100): Promise<SessionSummary[]> {
  const { results } = await db
    .prepare(
      `SELECT ${SUMMARY_COLUMNS} FROM estimates me
       JOIN estimation_sessions s ON s.id = me.session_id
       LEFT JOIN projects p ON p.id = s.project_id
       WHERE me.user_id = ? AND (s.owner_id IS NULL OR s.owner_id != ?)
       ORDER BY me.updated_at DESC LIMIT ?`,
    )
    .bind(userId, userId, limit)
    .all<SessionSummary>()
  return results
}

export async function listProjectSessions(db: D1Database, projectId: string): Promise<SessionSummary[]> {
  const { results } = await db
    .prepare(
      `SELECT ${SUMMARY_COLUMNS} FROM estimation_sessions s LEFT JOIN projects p ON p.id = s.project_id
       WHERE s.project_id = ? ORDER BY s.created_at DESC`,
    )
    .bind(projectId)
    .all<SessionSummary>()
  return results
}

export async function deleteSession(db: D1Database, sessionId: string): Promise<void> {
  await db.prepare('DELETE FROM estimation_sessions WHERE id = ?').bind(sessionId).run()
}

export async function setRevealed(db: D1Database, sessionId: string, revealed: boolean): Promise<void> {
  await db
    .prepare('UPDATE estimation_sessions SET is_revealed = ?, updated_at = ? WHERE id = ?')
    .bind(revealed ? 1 : 0, Date.now(), sessionId)
    .run()
}

/** 工数を確定（カードも公開し、タイマーを止める） */
export async function finalizeSession(db: D1Database, sessionId: string, finalEstimate: number): Promise<void> {
  await db
    .prepare(
      `UPDATE estimation_sessions SET status = 'FINALIZED', final_estimate = ?, is_revealed = 1,
         timer_end_at = NULL, timer_duration = NULL, updated_at = ? WHERE id = ?`,
    )
    .bind(finalEstimate, Date.now(), sessionId)
    .run()
}

/** 再投票: 全員の見積もりを未提出に戻し、非公開・未確定に戻す */
export async function resetSession(db: D1Database, sessionId: string): Promise<void> {
  const now = Date.now()
  await db.batch([
    db
      .prepare(
        `UPDATE estimation_sessions SET status = 'ACTIVE', final_estimate = NULL, is_revealed = 0,
           timer_end_at = NULL, timer_duration = NULL, updated_at = ? WHERE id = ?`,
      )
      .bind(now, sessionId),
    db.prepare('UPDATE estimates SET value = 0, updated_at = ? WHERE session_id = ?').bind(now, sessionId),
  ])
}

export async function setTimer(
  db: D1Database,
  sessionId: string,
  timer: { endAt: number; duration: number } | null,
): Promise<void> {
  await db
    .prepare('UPDATE estimation_sessions SET timer_end_at = ?, timer_duration = ?, updated_at = ? WHERE id = ?')
    .bind(timer?.endAt ?? null, timer?.duration ?? null, Date.now(), sessionId)
    .run()
}

// ---- 参加者 / 見積もり ----

export async function listParticipants(db: D1Database, sessionId: string): Promise<ParticipantRow[]> {
  const { results } = await db
    .prepare(
      `SELECT e.user_id, u.nickname, e.value, e.updated_at
       FROM estimates e JOIN users u ON u.id = e.user_id
       WHERE e.session_id = ? ORDER BY e.created_at ASC`,
    )
    .bind(sessionId)
    .all<ParticipantRow>()
  return results
}

/** 参加者として登録（既に参加済みなら何もしない） */
export async function ensureParticipant(db: D1Database, sessionId: string, userId: string): Promise<void> {
  const now = Date.now()
  await db
    .prepare('INSERT OR IGNORE INTO estimates (id, session_id, user_id, value, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)')
    .bind(newId(), sessionId, userId, now, now)
    .run()
}

export async function upsertEstimate(db: D1Database, sessionId: string, userId: string, value: number): Promise<void> {
  const now = Date.now()
  await db
    .prepare(
      `INSERT INTO estimates (id, session_id, user_id, value, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(session_id, user_id) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(newId(), sessionId, userId, value, now, now)
    .run()
}

export async function removeParticipant(db: D1Database, sessionId: string, userId: string): Promise<void> {
  await db.prepare('DELETE FROM estimates WHERE session_id = ? AND user_id = ?').bind(sessionId, userId).run()
}
