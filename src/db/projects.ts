import { and, asc, desc, eq, sql } from 'drizzle-orm'
import { newId, randomToken } from '../lib/crypto'
import type { Db } from './client'
import {
  estimationSessions,
  joinRequests,
  projectInvites,
  projectMembers,
  projects,
  users,
  type JoinRequestStatus,
  type Project,
  type Role,
} from './schema'

export type { Role } from './schema'

export type ProjectWithOwner = Project & { ownerNickname: string }

export type ProjectSummary = ProjectWithOwner & {
  role: Role
  sessionCount: number
  memberCount: number
}

export type Member = {
  id: string
  userId: string
  nickname: string
  email: string | null
  role: Role
  joinedAt: number
}

export type PendingJoinRequest = {
  id: string
  userId: string
  nickname: string
  email: string | null
  createdAt: number
}

export async function createProject(db: Db, input: { ownerId: string; name: string; description: string | null }): Promise<string> {
  const id = newId()
  const now = Date.now()
  await db.batch([
    db.insert(projects).values({ id, ...input, createdAt: now, updatedAt: now }),
    db.insert(projectMembers).values({ id: newId(), projectId: id, userId: input.ownerId, role: 'OWNER', joinedAt: now }),
  ])
  return id
}

const projectWithOwner = { project: projects, ownerNickname: users.nickname }

export async function findProject(db: Db, id: string): Promise<ProjectWithOwner | null> {
  const [row] = await db
    .select(projectWithOwner)
    .from(projects)
    .innerJoin(users, eq(users.id, projects.ownerId))
    .where(eq(projects.id, id))
    .limit(1)
  return row ? { ...row.project, ownerNickname: row.ownerNickname } : null
}

export async function updateProject(db: Db, id: string, input: { name: string; description: string | null }): Promise<void> {
  await db
    .update(projects)
    .set({ ...input, updatedAt: Date.now() })
    .where(eq(projects.id, id))
}

export async function deleteProject(db: Db, id: string): Promise<void> {
  await db.delete(projects).where(eq(projects.id, id))
}

/** 自分がオーナーまたはメンバーのプロジェクト一覧 */
export async function listProjectsForUser(db: Db, userId: string, limit = 200): Promise<ProjectSummary[]> {
  const rows = await db
    .select({
      ...projectWithOwner,
      role: projectMembers.role,
      sessionCount: sql<number>`(SELECT COUNT(*) FROM ${estimationSessions} WHERE ${estimationSessions.projectId} = ${projects.id})`,
      memberCount: sql<number>`(SELECT COUNT(*) FROM ${projectMembers} pm WHERE pm.project_id = ${projects.id})`,
    })
    .from(projectMembers)
    .innerJoin(projects, eq(projects.id, projectMembers.projectId))
    .innerJoin(users, eq(users.id, projects.ownerId))
    .where(eq(projectMembers.userId, userId))
    .orderBy(desc(projects.updatedAt))
    .limit(limit)
  return rows.map(({ project, ...rest }) => ({ ...project, ...rest }))
}

export async function getMemberRole(db: Db, projectId: string, userId: string): Promise<Role | null> {
  const row = await db.query.projectMembers.findFirst({
    columns: { role: true },
    where: and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, userId)),
  })
  return row?.role ?? null
}

export async function listMembers(db: Db, projectId: string): Promise<Member[]> {
  return db
    .select({
      id: projectMembers.id,
      userId: projectMembers.userId,
      nickname: users.nickname,
      email: users.email,
      role: projectMembers.role,
      joinedAt: projectMembers.joinedAt,
    })
    .from(projectMembers)
    .innerJoin(users, eq(users.id, projectMembers.userId))
    .where(eq(projectMembers.projectId, projectId))
    .orderBy(sql`CASE ${projectMembers.role} WHEN 'OWNER' THEN 0 ELSE 1 END`, asc(projectMembers.joinedAt))
}

/** メンバーを削除（オーナーは削除不可）。削除できたら true */
export async function removeMember(db: Db, projectId: string, memberId: string): Promise<boolean> {
  const member = await db.query.projectMembers.findFirst({
    where: and(eq(projectMembers.id, memberId), eq(projectMembers.projectId, projectId)),
  })
  if (!member || member.role === 'OWNER') return false
  await db.batch([
    db.delete(projectMembers).where(eq(projectMembers.id, memberId)),
    // 再申請できるよう参加申請も消す
    db.delete(joinRequests).where(and(eq(joinRequests.projectId, projectId), eq(joinRequests.userId, member.userId))),
  ])
  return true
}

// ---- 招待URL ----

export async function getInviteToken(db: Db, projectId: string): Promise<string | null> {
  const row = await db.query.projectInvites.findFirst({ columns: { token: true }, where: eq(projectInvites.projectId, projectId) })
  return row?.token ?? null
}

/** 招待トークンを発行（既存があれば再発行して古いURLを無効化） */
export async function regenerateInviteToken(db: Db, projectId: string): Promise<string> {
  const token = randomToken(24)
  const now = Date.now()
  await db
    .insert(projectInvites)
    .values({ id: newId(), projectId, token, createdAt: now, updatedAt: now })
    .onConflictDoUpdate({ target: projectInvites.projectId, set: { token, updatedAt: now } })
  return token
}

export async function findProjectByInviteToken(db: Db, token: string): Promise<ProjectWithOwner | null> {
  const [row] = await db
    .select(projectWithOwner)
    .from(projectInvites)
    .innerJoin(projects, eq(projects.id, projectInvites.projectId))
    .innerJoin(users, eq(users.id, projects.ownerId))
    .where(eq(projectInvites.token, token))
    .limit(1)
  return row ? { ...row.project, ownerNickname: row.ownerNickname } : null
}

// ---- 参加申請 ----

export async function findJoinRequestStatus(db: Db, projectId: string, userId: string): Promise<JoinRequestStatus | null> {
  const row = await db.query.joinRequests.findFirst({
    columns: { status: true },
    where: and(eq(joinRequests.projectId, projectId), eq(joinRequests.userId, userId)),
  })
  return row?.status ?? null
}

export async function createJoinRequest(db: Db, projectId: string, userId: string): Promise<void> {
  const now = Date.now()
  await db.insert(joinRequests).values({ id: newId(), projectId, userId, status: 'PENDING', createdAt: now, updatedAt: now })
}

export async function listPendingJoinRequests(db: Db, projectId: string): Promise<PendingJoinRequest[]> {
  return db
    .select({
      id: joinRequests.id,
      userId: joinRequests.userId,
      nickname: users.nickname,
      email: users.email,
      createdAt: joinRequests.createdAt,
    })
    .from(joinRequests)
    .innerJoin(users, eq(users.id, joinRequests.userId))
    .where(and(eq(joinRequests.projectId, projectId), eq(joinRequests.status, 'PENDING')))
    .orderBy(asc(joinRequests.createdAt))
}

function pendingRequest(projectId: string, requestId: string) {
  return and(eq(joinRequests.id, requestId), eq(joinRequests.projectId, projectId), eq(joinRequests.status, 'PENDING'))
}

/** 申請を承認してメンバーに追加。処理できたら true */
export async function approveJoinRequest(db: Db, projectId: string, requestId: string): Promise<boolean> {
  const req = await db.query.joinRequests.findFirst({ columns: { userId: true }, where: pendingRequest(projectId, requestId) })
  if (!req) return false
  const now = Date.now()
  await db.batch([
    db
      .insert(projectMembers)
      .values({ id: newId(), projectId, userId: req.userId, role: 'MEMBER', joinedAt: now })
      .onConflictDoNothing(),
    db.update(joinRequests).set({ status: 'APPROVED', updatedAt: now }).where(eq(joinRequests.id, requestId)),
  ])
  return true
}

/** 申請を拒否（レコードを削除して再申請可能にする）。処理できたら true */
export async function rejectJoinRequest(db: Db, projectId: string, requestId: string): Promise<boolean> {
  const deleted = await db.delete(joinRequests).where(pendingRequest(projectId, requestId)).returning({ id: joinRequests.id })
  return deleted.length > 0
}
