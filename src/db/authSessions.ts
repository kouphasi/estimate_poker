import { and, eq, gt, lte } from 'drizzle-orm'
import type { CurrentUser } from '../env'
import { randomToken, sha256Hex } from '../lib/crypto'
import type { Db } from './client'
import { authSessions, users } from './schema'

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000 // 30日

/** ログインセッションを作成し、Cookie に入れる生トークンを返す */
export async function createAuthSession(db: Db, userId: string): Promise<string> {
  const token = randomToken(32)
  const now = Date.now()
  await db.insert(authSessions).values({ id: await sha256Hex(token), userId, expiresAt: now + SESSION_TTL_MS, createdAt: now })
  return token
}

export async function findUserBySessionToken(db: Db, token: string): Promise<CurrentUser | null> {
  const [row] = await db
    .select({ id: users.id, nickname: users.nickname, email: users.email, isGuest: users.isGuest })
    .from(authSessions)
    .innerJoin(users, eq(users.id, authSessions.userId))
    .where(and(eq(authSessions.id, await sha256Hex(token)), gt(authSessions.expiresAt, Date.now())))
    .limit(1)
  return row ?? null
}

export async function deleteAuthSession(db: Db, token: string): Promise<void> {
  await db.delete(authSessions).where(eq(authSessions.id, await sha256Hex(token)))
}

export async function deleteExpiredAuthSessions(db: Db): Promise<void> {
  await db.delete(authSessions).where(lte(authSessions.expiresAt, Date.now()))
}
