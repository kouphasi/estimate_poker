import { and, count, desc, eq, gt, lte } from 'drizzle-orm'
import { newId } from '../lib/crypto'
import type { Db } from './client'
import { oauthAccounts, passkeys, users, webauthnChallenges, type Passkey } from './schema'

export const CHALLENGE_TTL_MS = 5 * 60 * 1000 // 5分

// ---------------------------------------------------------------- パスキー

export async function listPasskeys(db: Db, userId: string): Promise<Passkey[]> {
  return db.select().from(passkeys).where(eq(passkeys.userId, userId)).orderBy(desc(passkeys.createdAt))
}

export async function findPasskeyById(db: Db, id: string): Promise<Passkey | undefined> {
  return db.query.passkeys.findFirst({ where: eq(passkeys.id, id) })
}

export type NewPasskey = {
  id: string
  userId: string
  publicKey: string
  counter: number
  transports: string[] | undefined
  name: string
  backedUp: boolean
}

function passkeyValues(input: NewPasskey) {
  return { ...input, transports: input.transports?.length ? JSON.stringify(input.transports) : null, createdAt: Date.now() }
}

export async function insertPasskey(db: Db, input: NewPasskey): Promise<void> {
  await db.insert(passkeys).values(passkeyValues(input))
}

/**
 * パスキーだけでアカウントを作成する（パスワードなし）。
 * guestId があればそのゲストをアカウントに昇格し、作成済みのセッションや見積もりを引き継ぐ。
 */
export async function createAccountWithPasskey(
  db: Db,
  user: PendingUser,
  passkey: Omit<NewPasskey, 'userId'>,
): Promise<void> {
  const now = Date.now()
  const userWrite = user.guestId
    ? db
        .update(users)
        .set({ email: user.email, nickname: user.nickname, isGuest: false, updatedAt: now })
        .where(and(eq(users.id, user.guestId), eq(users.isGuest, true)))
    : db.insert(users).values({ id: user.id, email: user.email, nickname: user.nickname, isGuest: false, createdAt: now, updatedAt: now })
  await db.batch([userWrite, db.insert(passkeys).values(passkeyValues({ ...passkey, userId: user.id }))])
}

export async function recordPasskeyUse(db: Db, id: string, input: { counter: number; backedUp: boolean }): Promise<void> {
  await db
    .update(passkeys)
    .set({ ...input, lastUsedAt: Date.now() })
    .where(eq(passkeys.id, id))
}

/** 自分のパスキーのみ削除できる。削除できたら true */
export async function deletePasskey(db: Db, userId: string, id: string): Promise<boolean> {
  const rows = await db
    .delete(passkeys)
    .where(and(eq(passkeys.id, id), eq(passkeys.userId, userId)))
    .returning({ id: passkeys.id })
  return rows.length > 0
}

/** パスキー以外のログイン手段（パスワード / Google）を持っているか */
export async function hasNonPasskeyLogin(db: Db, userId: string): Promise<boolean> {
  const [[user], [oauth]] = await db.batch([
    db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, userId)),
    db.select({ n: count() }).from(oauthAccounts).where(eq(oauthAccounts.userId, userId)),
  ])
  return Boolean(user?.passwordHash) || (oauth?.n ?? 0) > 0
}

export function parseTransports(value: string | null): string[] | undefined {
  if (!value) return undefined
  try {
    const parsed: unknown = JSON.parse(value)
    return Array.isArray(parsed) ? parsed.filter((t): t is string => typeof t === 'string') : undefined
  } catch {
    return undefined
  }
}

// ---------------------------------------------------------------- チャレンジ

export type ChallengeType = 'registration' | 'authentication'

/** パスキーでの新規登録で作成するユーザー。guestId があれば id === guestId */
export type PendingUser = { id: string; email: string | null; nickname: string; guestId?: string }

/** チャレンジを保存し、その ID を返す */
export async function createChallenge(
  db: Db,
  input: { challenge: string; type: ChallengeType; userId?: string; pendingUser?: PendingUser },
): Promise<string> {
  const id = newId()
  await db.insert(webauthnChallenges).values({
    id,
    challenge: input.challenge,
    type: input.type,
    userId: input.userId ?? null,
    pendingUser: input.pendingUser ? JSON.stringify(input.pendingUser) : null,
    expiresAt: Date.now() + CHALLENGE_TTL_MS,
  })
  return id
}

/** チャレンジを取り出して削除する（使い捨て）。期限切れ・種別違いは undefined */
export async function consumeChallenge(
  db: Db,
  id: string,
  type: ChallengeType,
): Promise<{ challenge: string; userId: string | null; pendingUser: PendingUser | null } | undefined> {
  const [row] = await db
    .delete(webauthnChallenges)
    .where(and(eq(webauthnChallenges.id, id), eq(webauthnChallenges.type, type), gt(webauthnChallenges.expiresAt, Date.now())))
    .returning({ challenge: webauthnChallenges.challenge, userId: webauthnChallenges.userId, pendingUser: webauthnChallenges.pendingUser })
  if (!row) return undefined
  return { ...row, pendingUser: row.pendingUser ? (JSON.parse(row.pendingUser) as PendingUser) : null }
}

export async function deleteExpiredChallenges(db: Db): Promise<void> {
  await db.delete(webauthnChallenges).where(lte(webauthnChallenges.expiresAt, Date.now()))
}
