import { and, eq, inArray } from 'drizzle-orm'
import { newId } from '../lib/crypto'
import type { Db } from './client'
import { estimates, estimationSessions, oauthAccounts, users, type User } from './schema'

export async function findUserById(db: Db, id: string): Promise<User | undefined> {
  return db.query.users.findFirst({ where: eq(users.id, id) })
}

export async function findUserByEmail(db: Db, email: string): Promise<User | undefined> {
  return db.query.users.findFirst({ where: eq(users.email, email) })
}

export async function createGuestUser(db: Db, nickname: string): Promise<User> {
  const now = Date.now()
  const [user] = await db
    .insert(users)
    .values({ id: newId(), nickname, isGuest: true, createdAt: now, updatedAt: now })
    .returning()
  return user
}

export async function createAccountUser(
  db: Db,
  input: { email: string | null; passwordHash: string | null; nickname: string },
): Promise<User> {
  const now = Date.now()
  const [user] = await db
    .insert(users)
    .values({ id: newId(), ...input, isGuest: false, createdAt: now, updatedAt: now })
    .returning()
  return user
}

/** ゲストユーザーをそのままアカウントに昇格（作成済みのセッションや見積もりを引き継ぐ） */
export async function upgradeGuestUser(
  db: Db,
  id: string,
  input: { email: string; passwordHash: string; nickname: string },
): Promise<void> {
  await db
    .update(users)
    .set({ ...input, isGuest: false, updatedAt: Date.now() })
    .where(and(eq(users.id, id), eq(users.isGuest, true)))
}

export async function updateNickname(db: Db, id: string, nickname: string): Promise<void> {
  await db.update(users).set({ nickname, updatedAt: Date.now() }).where(eq(users.id, id))
}

export async function updatePasswordHash(db: Db, id: string, passwordHash: string): Promise<void> {
  await db.update(users).set({ passwordHash, updatedAt: Date.now() }).where(eq(users.id, id))
}

export async function findUserByOAuthAccount(db: Db, provider: string, providerAccountId: string): Promise<User | undefined> {
  const [row] = await db
    .select({ user: users })
    .from(oauthAccounts)
    .innerJoin(users, eq(users.id, oauthAccounts.userId))
    .where(and(eq(oauthAccounts.provider, provider), eq(oauthAccounts.providerAccountId, providerAccountId)))
    .limit(1)
  return row?.user
}

export async function linkOAuthAccount(db: Db, userId: string, provider: string, providerAccountId: string): Promise<void> {
  await db
    .insert(oauthAccounts)
    .values({ id: newId(), userId, provider, providerAccountId, createdAt: Date.now() })
    .onConflictDoNothing()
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
