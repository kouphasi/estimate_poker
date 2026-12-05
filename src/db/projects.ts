import { newId, randomToken } from '../lib/crypto'

export type Role = 'OWNER' | 'MEMBER'

export type ProjectRow = {
  id: string
  name: string
  description: string | null
  owner_id: string
  created_at: number
  updated_at: number
}

export type ProjectSummary = ProjectRow & {
  role: Role
  owner_nickname: string
  session_count: number
  member_count: number
}

export type MemberRow = {
  id: string
  user_id: string
  nickname: string
  email: string | null
  role: Role
  joined_at: number
}

export type JoinRequestRow = {
  id: string
  project_id: string
  user_id: string
  nickname: string
  email: string | null
  status: 'PENDING' | 'APPROVED' | 'REJECTED'
  created_at: number
}

export async function createProject(
  db: D1Database,
  input: { ownerId: string; name: string; description: string | null },
): Promise<string> {
  const id = newId()
  const now = Date.now()
  await db.batch([
    db
      .prepare('INSERT INTO projects (id, name, description, owner_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(id, input.name, input.description, input.ownerId, now, now),
    db
      .prepare("INSERT INTO project_members (id, project_id, user_id, role, joined_at) VALUES (?, ?, ?, 'OWNER', ?)")
      .bind(newId(), id, input.ownerId, now),
  ])
  return id
}

export async function findProject(db: D1Database, id: string): Promise<(ProjectRow & { owner_nickname: string }) | null> {
  return db
    .prepare(
      `SELECT p.*, u.nickname AS owner_nickname FROM projects p
       JOIN users u ON u.id = p.owner_id WHERE p.id = ?`,
    )
    .bind(id)
    .first()
}

export async function updateProject(
  db: D1Database,
  id: string,
  input: { name: string; description: string | null },
): Promise<void> {
  await db
    .prepare('UPDATE projects SET name = ?, description = ?, updated_at = ? WHERE id = ?')
    .bind(input.name, input.description, Date.now(), id)
    .run()
}

export async function deleteProject(db: D1Database, id: string): Promise<void> {
  await db.prepare('DELETE FROM projects WHERE id = ?').bind(id).run()
}

/** 自分がオーナーまたはメンバーのプロジェクト一覧 */
export async function listProjectsForUser(db: D1Database, userId: string, limit = 200): Promise<ProjectSummary[]> {
  const { results } = await db
    .prepare(
      `SELECT p.*, m.role, u.nickname AS owner_nickname,
         (SELECT COUNT(*) FROM estimation_sessions s WHERE s.project_id = p.id) AS session_count,
         (SELECT COUNT(*) FROM project_members pm WHERE pm.project_id = p.id) AS member_count
       FROM project_members m
       JOIN projects p ON p.id = m.project_id
       JOIN users u ON u.id = p.owner_id
       WHERE m.user_id = ?
       ORDER BY p.updated_at DESC
       LIMIT ?`,
    )
    .bind(userId, limit)
    .all<ProjectSummary>()
  return results
}

export async function getMemberRole(db: D1Database, projectId: string, userId: string): Promise<Role | null> {
  const row = await db
    .prepare('SELECT role FROM project_members WHERE project_id = ? AND user_id = ?')
    .bind(projectId, userId)
    .first<{ role: Role }>()
  return row?.role ?? null
}

export async function listMembers(db: D1Database, projectId: string): Promise<MemberRow[]> {
  const { results } = await db
    .prepare(
      `SELECT m.id, m.user_id, u.nickname, u.email, m.role, m.joined_at
       FROM project_members m JOIN users u ON u.id = m.user_id
       WHERE m.project_id = ?
       ORDER BY CASE m.role WHEN 'OWNER' THEN 0 ELSE 1 END, m.joined_at ASC`,
    )
    .bind(projectId)
    .all<MemberRow>()
  return results
}

/** メンバーを削除（オーナーは削除不可）。削除できたら true */
export async function removeMember(db: D1Database, projectId: string, memberId: string): Promise<boolean> {
  const member = await db
    .prepare('SELECT user_id, role FROM project_members WHERE id = ? AND project_id = ?')
    .bind(memberId, projectId)
    .first<{ user_id: string; role: Role }>()
  if (!member || member.role === 'OWNER') return false
  await db.batch([
    db.prepare('DELETE FROM project_members WHERE id = ?').bind(memberId),
    // 再申請できるよう参加申請も消す
    db.prepare('DELETE FROM join_requests WHERE project_id = ? AND user_id = ?').bind(projectId, member.user_id),
  ])
  return true
}

// ---- 招待URL ----

export async function getInviteToken(db: D1Database, projectId: string): Promise<string | null> {
  const row = await db.prepare('SELECT token FROM project_invites WHERE project_id = ?').bind(projectId).first<{ token: string }>()
  return row?.token ?? null
}

/** 招待トークンを発行（既存があれば再発行して古いURLを無効化） */
export async function regenerateInviteToken(db: D1Database, projectId: string): Promise<string> {
  const token = randomToken(24)
  const now = Date.now()
  await db
    .prepare(
      `INSERT INTO project_invites (id, project_id, token, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(project_id) DO UPDATE SET token = excluded.token, updated_at = excluded.updated_at`,
    )
    .bind(newId(), projectId, token, now, now)
    .run()
  return token
}

export async function findProjectByInviteToken(
  db: D1Database,
  token: string,
): Promise<(ProjectRow & { owner_nickname: string }) | null> {
  return db
    .prepare(
      `SELECT p.*, u.nickname AS owner_nickname FROM project_invites i
       JOIN projects p ON p.id = i.project_id
       JOIN users u ON u.id = p.owner_id
       WHERE i.token = ?`,
    )
    .bind(token)
    .first()
}

// ---- 参加申請 ----

export async function findJoinRequestStatus(
  db: D1Database,
  projectId: string,
  userId: string,
): Promise<JoinRequestRow['status'] | null> {
  const row = await db
    .prepare('SELECT status FROM join_requests WHERE project_id = ? AND user_id = ?')
    .bind(projectId, userId)
    .first<{ status: JoinRequestRow['status'] }>()
  return row?.status ?? null
}

export async function createJoinRequest(db: D1Database, projectId: string, userId: string): Promise<void> {
  const now = Date.now()
  await db
    .prepare("INSERT INTO join_requests (id, project_id, user_id, status, created_at, updated_at) VALUES (?, ?, ?, 'PENDING', ?, ?)")
    .bind(newId(), projectId, userId, now, now)
    .run()
}

export async function listPendingJoinRequests(db: D1Database, projectId: string): Promise<JoinRequestRow[]> {
  const { results } = await db
    .prepare(
      `SELECT r.id, r.project_id, r.user_id, u.nickname, u.email, r.status, r.created_at
       FROM join_requests r JOIN users u ON u.id = r.user_id
       WHERE r.project_id = ? AND r.status = 'PENDING'
       ORDER BY r.created_at ASC`,
    )
    .bind(projectId)
    .all<JoinRequestRow>()
  return results
}

/** 申請を承認してメンバーに追加。処理できたら true */
export async function approveJoinRequest(db: D1Database, projectId: string, requestId: string): Promise<boolean> {
  const req = await db
    .prepare("SELECT user_id FROM join_requests WHERE id = ? AND project_id = ? AND status = 'PENDING'")
    .bind(requestId, projectId)
    .first<{ user_id: string }>()
  if (!req) return false
  const now = Date.now()
  await db.batch([
    db
      .prepare("INSERT OR IGNORE INTO project_members (id, project_id, user_id, role, joined_at) VALUES (?, ?, ?, 'MEMBER', ?)")
      .bind(newId(), projectId, req.user_id, now),
    db.prepare("UPDATE join_requests SET status = 'APPROVED', updated_at = ? WHERE id = ?").bind(now, requestId),
  ])
  return true
}

/** 申請を拒否（レコードを削除して再申請可能にする）。処理できたら true */
export async function rejectJoinRequest(db: D1Database, projectId: string, requestId: string): Promise<boolean> {
  const res = await db
    .prepare("DELETE FROM join_requests WHERE id = ? AND project_id = ? AND status = 'PENDING'")
    .bind(requestId, projectId)
    .run()
  return res.meta.changes > 0
}
