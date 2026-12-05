import type { CurrentUser } from '../env'
import { randomToken, sha256Hex } from '../lib/crypto'
import type { UserRow } from './users'

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000 // 30日

/** ログインセッションを作成し、Cookie に入れる生トークンを返す */
export async function createAuthSession(db: D1Database, userId: string): Promise<string> {
  const token = randomToken(32)
  const now = Date.now()
  await db
    .prepare('INSERT INTO auth_sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
    .bind(await sha256Hex(token), userId, now + SESSION_TTL_MS, now)
    .run()
  return token
}

export async function findUserBySessionToken(db: D1Database, token: string): Promise<CurrentUser | null> {
  const row = await db
    .prepare(
      `SELECT u.id, u.nickname, u.email, u.is_guest FROM auth_sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.id = ? AND s.expires_at > ?`,
    )
    .bind(await sha256Hex(token), Date.now())
    .first<Pick<UserRow, 'id' | 'nickname' | 'email' | 'is_guest'>>()
  if (!row) return null
  return { id: row.id, nickname: row.nickname, email: row.email, isGuest: row.is_guest === 1 }
}

export async function deleteAuthSession(db: D1Database, token: string): Promise<void> {
  await db.prepare('DELETE FROM auth_sessions WHERE id = ?').bind(await sha256Hex(token)).run()
}

export async function deleteExpiredAuthSessions(db: D1Database): Promise<void> {
  await db.prepare('DELETE FROM auth_sessions WHERE expires_at <= ?').bind(Date.now()).run()
}
