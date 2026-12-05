import { and, asc, desc, eq, isNull, ne, or, sql } from 'drizzle-orm'
import { newId, newShareToken } from '../lib/crypto'
import type { Db } from './client'
import { estimates, estimationSessions, projects, users, type EstimationSession } from './schema'

export type { SessionStatus } from './schema'

export type SessionWithProject = EstimationSession & {
  projectName: string | null
  projectOwnerId: string | null
}

export type SessionSummary = EstimationSession & {
  projectName: string | null
  participantCount: number
  votedCount: number
}

export type Participant = {
  userId: string
  nickname: string
  value: number
  updatedAt: number
}

/** セッションを作成し、作成者を参加者として登録する */
export async function createSession(
  db: Db,
  input: { name: string | null; ownerId: string; projectId: string | null },
): Promise<EstimationSession> {
  const now = Date.now()
  const id = newId()
  const [[session]] = await db.batch([
    db
      .insert(estimationSessions)
      .values({ id, ...input, shareToken: newShareToken(), createdAt: now, updatedAt: now })
      .returning(),
    db.insert(estimates).values({ id: newId(), sessionId: id, userId: input.ownerId, value: 0, createdAt: now, updatedAt: now }),
  ])
  return session
}

export async function findSessionByShareToken(db: Db, shareToken: string): Promise<SessionWithProject | null> {
  const [row] = await db
    .select({ session: estimationSessions, projectName: projects.name, projectOwnerId: projects.ownerId })
    .from(estimationSessions)
    .leftJoin(projects, eq(projects.id, estimationSessions.projectId))
    .where(eq(estimationSessions.shareToken, shareToken))
    .limit(1)
  return row ? { ...row.session, projectName: row.projectName, projectOwnerId: row.projectOwnerId } : null
}

const summaryColumns = {
  session: estimationSessions,
  projectName: projects.name,
  participantCount: sql<number>`(SELECT COUNT(*) FROM ${estimates} e WHERE e.session_id = ${estimationSessions.id})`,
  votedCount: sql<number>`(SELECT COUNT(*) FROM ${estimates} e WHERE e.session_id = ${estimationSessions.id} AND e.value > 0)`,
}

function toSummary({ session, ...rest }: { session: EstimationSession; projectName: string | null; participantCount: number; votedCount: number }): SessionSummary {
  return { ...session, ...rest }
}

/** 自分が作成したセッション */
export async function listOwnedSessions(db: Db, userId: string, limit = 100): Promise<SessionSummary[]> {
  const rows = await db
    .select(summaryColumns)
    .from(estimationSessions)
    .leftJoin(projects, eq(projects.id, estimationSessions.projectId))
    .where(eq(estimationSessions.ownerId, userId))
    .orderBy(desc(estimationSessions.createdAt))
    .limit(limit)
  return rows.map(toSummary)
}

/** 参加した（自分がオーナーではない）セッション */
export async function listJoinedSessions(db: Db, userId: string, limit = 100): Promise<SessionSummary[]> {
  const rows = await db
    .select(summaryColumns)
    .from(estimates)
    .innerJoin(estimationSessions, eq(estimationSessions.id, estimates.sessionId))
    .leftJoin(projects, eq(projects.id, estimationSessions.projectId))
    .where(and(eq(estimates.userId, userId), or(isNull(estimationSessions.ownerId), ne(estimationSessions.ownerId, userId))))
    .orderBy(desc(estimates.updatedAt))
    .limit(limit)
  return rows.map(toSummary)
}

export async function listProjectSessions(db: Db, projectId: string): Promise<SessionSummary[]> {
  const rows = await db
    .select(summaryColumns)
    .from(estimationSessions)
    .leftJoin(projects, eq(projects.id, estimationSessions.projectId))
    .where(eq(estimationSessions.projectId, projectId))
    .orderBy(desc(estimationSessions.createdAt))
  return rows.map(toSummary)
}

export async function deleteSession(db: Db, sessionId: string): Promise<void> {
  await db.delete(estimationSessions).where(eq(estimationSessions.id, sessionId))
}

async function updateSession(db: Db, sessionId: string, values: Partial<EstimationSession>): Promise<void> {
  await db
    .update(estimationSessions)
    .set({ ...values, updatedAt: Date.now() })
    .where(eq(estimationSessions.id, sessionId))
}

export async function setRevealed(db: Db, sessionId: string, isRevealed: boolean): Promise<void> {
  await updateSession(db, sessionId, { isRevealed })
}

/** 工数を確定（カードも公開し、タイマーを止める） */
export async function finalizeSession(db: Db, sessionId: string, finalEstimate: number): Promise<void> {
  await updateSession(db, sessionId, {
    status: 'FINALIZED',
    finalEstimate,
    isRevealed: true,
    timerEndAt: null,
    timerDuration: null,
  })
}

/** 再投票: 全員の見積もりを未提出に戻し、非公開・未確定に戻す */
export async function resetSession(db: Db, sessionId: string): Promise<void> {
  const now = Date.now()
  await db.batch([
    db
      .update(estimationSessions)
      .set({ status: 'ACTIVE', finalEstimate: null, isRevealed: false, timerEndAt: null, timerDuration: null, updatedAt: now })
      .where(eq(estimationSessions.id, sessionId)),
    db.update(estimates).set({ value: 0, updatedAt: now }).where(eq(estimates.sessionId, sessionId)),
  ])
}

export async function setTimer(db: Db, sessionId: string, timer: { endAt: number; duration: number } | null): Promise<void> {
  await updateSession(db, sessionId, { timerEndAt: timer?.endAt ?? null, timerDuration: timer?.duration ?? null })
}

// ---- 参加者 / 見積もり ----

export async function listParticipants(db: Db, sessionId: string): Promise<Participant[]> {
  return db
    .select({ userId: estimates.userId, nickname: users.nickname, value: estimates.value, updatedAt: estimates.updatedAt })
    .from(estimates)
    .innerJoin(users, eq(users.id, estimates.userId))
    .where(eq(estimates.sessionId, sessionId))
    .orderBy(asc(estimates.createdAt))
}

/** 参加者として登録（既に参加済みなら何もしない） */
export async function ensureParticipant(db: Db, sessionId: string, userId: string): Promise<void> {
  const now = Date.now()
  await db.insert(estimates).values({ id: newId(), sessionId, userId, value: 0, createdAt: now, updatedAt: now }).onConflictDoNothing()
}

export async function upsertEstimate(db: Db, sessionId: string, userId: string, value: number): Promise<void> {
  const now = Date.now()
  await db
    .insert(estimates)
    .values({ id: newId(), sessionId, userId, value, createdAt: now, updatedAt: now })
    .onConflictDoUpdate({ target: [estimates.sessionId, estimates.userId], set: { value, updatedAt: now } })
}

export async function removeParticipant(db: Db, sessionId: string, userId: string): Promise<void> {
  await db.delete(estimates).where(and(eq(estimates.sessionId, sessionId), eq(estimates.userId, userId)))
}
