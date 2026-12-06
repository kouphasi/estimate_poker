import { and, eq, inArray } from 'drizzle-orm'
import { newId } from '../lib/crypto'
import type { Db } from './client'
import { estimates, estimationSessions, users, type User } from './schema'

export async function findUserById(db: Db, id: string): Promise<User | undefined> {
  return db.query.users.findFirst({ where: eq(users.id, id) })
}

export async function createGuestUser(db: Db, nickname: string): Promise<User> {
  const now = Date.now()
  const [user] = await db
    .insert(users)
    .values({ id: newId(), nickname, isGuest: true, createdAt: now, updatedAt: now })
    .returning()
  return user
}

export async function updateNickname(db: Db, id: string, nickname: string): Promise<void> {
  await db.update(users).set({ nickname, updatedAt: Date.now() }).where(eq(users.id, id))
}

/**
 * ゲストユーザーのデータをアカウントへ統合し、ゲストを削除する。
 * ゲストで作ったセッションのオーナー権と見積もりが引き継がれる。
 */
export async function mergeGuestInto(db: Db, guestId: string, userId: string): Promise<void> {
  if (guestId === userId) return
  // 同じセッションに両方の見積もりがある場合はアカウント側を優先
  const accountSessions = db.select({ id: estimates.sessionId }).from(estimates).where(eq(estimates.userId, userId))
  await db.batch([
    db.update(estimationSessions).set({ ownerId: userId }).where(eq(estimationSessions.ownerId, guestId)),
    db.delete(estimates).where(and(eq(estimates.userId, guestId), inArray(estimates.sessionId, accountSessions))),
    db.update(estimates).set({ userId }).where(eq(estimates.userId, guestId)),
    db.delete(users).where(and(eq(users.id, guestId), eq(users.isGuest, true))),
  ])
}
