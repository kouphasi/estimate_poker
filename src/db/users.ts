import { newId } from '../lib/crypto'

export type UserRow = {
  id: string
  email: string | null
  password_hash: string | null
  nickname: string
  is_guest: number
  created_at: number
  updated_at: number
}

export async function findUserById(db: D1Database, id: string): Promise<UserRow | null> {
  return db.prepare('SELECT * FROM users WHERE id = ?').bind(id).first<UserRow>()
}

export async function findUserByEmail(db: D1Database, email: string): Promise<UserRow | null> {
  return db.prepare('SELECT * FROM users WHERE email = ?').bind(email).first<UserRow>()
}

export async function createGuestUser(db: D1Database, nickname: string): Promise<UserRow> {
  const now = Date.now()
  const user: UserRow = {
    id: newId(),
    email: null,
    password_hash: null,
    nickname,
    is_guest: 1,
    created_at: now,
    updated_at: now,
  }
  await db
    .prepare('INSERT INTO users (id, email, password_hash, nickname, is_guest, created_at, updated_at) VALUES (?, NULL, NULL, ?, 1, ?, ?)')
    .bind(user.id, nickname, now, now)
    .run()
  return user
}

export async function createAccountUser(
  db: D1Database,
  input: { email: string | null; passwordHash: string | null; nickname: string },
): Promise<UserRow> {
  const now = Date.now()
  const id = newId()
  await db
    .prepare('INSERT INTO users (id, email, password_hash, nickname, is_guest, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?)')
    .bind(id, input.email, input.passwordHash, input.nickname, now, now)
    .run()
  return {
    id,
    email: input.email,
    password_hash: input.passwordHash,
    nickname: input.nickname,
    is_guest: 0,
    created_at: now,
    updated_at: now,
  }
}

/** ゲストユーザーをそのままアカウントに昇格（作成済みのセッションや見積もりを引き継ぐ） */
export async function upgradeGuestUser(
  db: D1Database,
  id: string,
  input: { email: string; passwordHash: string; nickname: string },
): Promise<void> {
  await db
    .prepare('UPDATE users SET email = ?, password_hash = ?, nickname = ?, is_guest = 0, updated_at = ? WHERE id = ? AND is_guest = 1')
    .bind(input.email, input.passwordHash, input.nickname, Date.now(), id)
    .run()
}

export async function updateNickname(db: D1Database, id: string, nickname: string): Promise<void> {
  await db.prepare('UPDATE users SET nickname = ?, updated_at = ? WHERE id = ?').bind(nickname, Date.now(), id).run()
}

export async function updatePasswordHash(db: D1Database, id: string, passwordHash: string): Promise<void> {
  await db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').bind(passwordHash, Date.now(), id).run()
}

export async function findUserByOAuthAccount(
  db: D1Database,
  provider: string,
  providerAccountId: string,
): Promise<UserRow | null> {
  return db
    .prepare(
      `SELECT u.* FROM oauth_accounts a JOIN users u ON u.id = a.user_id
       WHERE a.provider = ? AND a.provider_account_id = ?`,
    )
    .bind(provider, providerAccountId)
    .first<UserRow>()
}

export async function linkOAuthAccount(
  db: D1Database,
  userId: string,
  provider: string,
  providerAccountId: string,
): Promise<void> {
  await db
    .prepare('INSERT OR IGNORE INTO oauth_accounts (id, user_id, provider, provider_account_id, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(newId(), userId, provider, providerAccountId, Date.now())
    .run()
}

/**
 * ゲストユーザーのデータをアカウントへ統合し、ゲストを削除する。
 * ゲストで作ったセッションのオーナー権と見積もりが引き継がれる。
 */
export async function mergeGuestInto(db: D1Database, guestId: string, userId: string): Promise<void> {
  if (guestId === userId) return
  await db.batch([
    db.prepare('UPDATE estimation_sessions SET owner_id = ? WHERE owner_id = ?').bind(userId, guestId),
    // 同じセッションに両方の見積もりがある場合はアカウント側を優先（UNIQUE制約違反は無視）
    db.prepare('UPDATE OR IGNORE estimates SET user_id = ? WHERE user_id = ?').bind(userId, guestId),
    db.prepare('DELETE FROM users WHERE id = ? AND is_guest = 1').bind(guestId),
  ])
}
