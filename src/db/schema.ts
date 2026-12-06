// Drizzle スキーマ定義。マイグレーションはここから `npm run db:generate` で生成する。
// 日時はすべて UNIX エポックミリ秒（number）。
import { sql } from 'drizzle-orm'
import { check, index, integer, real, sqliteTable, text, unique } from 'drizzle-orm/sqlite-core'

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  email: text('email').unique(),
  passwordHash: text('password_hash'),
  nickname: text('nickname').notNull(),
  isGuest: integer('is_guest', { mode: 'boolean' }).notNull().default(true),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
})

/** 外部ID連携 (Google OAuth) */
export const oauthAccounts = sqliteTable(
  'oauth_accounts',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    providerAccountId: text('provider_account_id').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [unique().on(t.provider, t.providerAccountId), index('idx_oauth_accounts_user').on(t.userId)],
)

/** ログインセッション。id は Cookie に入れるトークンの SHA-256 */
export const authSessions = sqliteTable(
  'auth_sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: integer('expires_at').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('idx_auth_sessions_user').on(t.userId)],
)

/** パスキー（WebAuthn 認証器）。id は credential ID（base64url） */
export const passkeys = sqliteTable(
  'passkeys',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** COSE 公開鍵（base64url） */
    publicKey: text('public_key').notNull(),
    counter: integer('counter').notNull().default(0),
    /** AuthenticatorTransport[] の JSON */
    transports: text('transports'),
    name: text('name').notNull(),
    backedUp: integer('backed_up', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at').notNull(),
    lastUsedAt: integer('last_used_at'),
  },
  (t) => [index('idx_passkeys_user').on(t.userId)],
)

/** WebAuthn のチャレンジ（使い捨て・短命）。id は Cookie に入れる */
export const webauthnChallenges = sqliteTable(
  'webauthn_challenges',
  {
    id: text('id').primaryKey(),
    challenge: text('challenge').notNull(),
    type: text('type', { enum: ['registration', 'authentication'] }).notNull(),
    /** 登録時のみ。チャレンジを発行したユーザー */
    userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
    /** パスキーでの新規登録時のみ。作成予定のユーザー（JSON: PendingUser） */
    pendingUser: text('pending_user'),
    expiresAt: integer('expires_at').notNull(),
  },
  (t) => [
    index('idx_webauthn_challenges_expires').on(t.expiresAt),
    check('webauthn_challenges_type_check', sql`${t.type} IN ('registration', 'authentication')`),
  ],
)

export const projects = sqliteTable(
  'projects',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    description: text('description'),
    ownerId: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [index('idx_projects_owner').on(t.ownerId)],
)

export const ROLES = ['OWNER', 'MEMBER'] as const
export type Role = (typeof ROLES)[number]

export const projectMembers = sqliteTable(
  'project_members',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ROLES }).notNull().default('MEMBER'),
    joinedAt: integer('joined_at').notNull(),
  },
  (t) => [
    unique().on(t.projectId, t.userId),
    index('idx_project_members_user').on(t.userId),
    check('project_members_role_check', sql`${t.role} IN ('OWNER', 'MEMBER')`),
  ],
)

export const projectInvites = sqliteTable('project_invites', {
  id: text('id').primaryKey(),
  projectId: text('project_id')
    .notNull()
    .unique()
    .references(() => projects.id, { onDelete: 'cascade' }),
  token: text('token').notNull().unique(),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
})

export const JOIN_REQUEST_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const
export type JoinRequestStatus = (typeof JOIN_REQUEST_STATUSES)[number]

export const joinRequests = sqliteTable(
  'join_requests',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: text('status', { enum: JOIN_REQUEST_STATUSES }).notNull().default('PENDING'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    unique().on(t.projectId, t.userId),
    check('join_requests_status_check', sql`${t.status} IN ('PENDING', 'APPROVED', 'REJECTED')`),
  ],
)

export const SESSION_STATUSES = ['ACTIVE', 'FINALIZED'] as const
export type SessionStatus = (typeof SESSION_STATUSES)[number]

export const estimationSessions = sqliteTable(
  'estimation_sessions',
  {
    id: text('id').primaryKey(),
    name: text('name'),
    shareToken: text('share_token').notNull().unique(),
    ownerId: text('owner_id').references(() => users.id, { onDelete: 'set null' }),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    isRevealed: integer('is_revealed', { mode: 'boolean' }).notNull().default(false),
    status: text('status', { enum: SESSION_STATUSES }).notNull().default('ACTIVE'),
    finalEstimate: real('final_estimate'),
    // 共有タイマー（全参加者に同期）
    timerEndAt: integer('timer_end_at'),
    timerDuration: integer('timer_duration'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('idx_estimation_sessions_owner').on(t.ownerId, t.createdAt),
    index('idx_estimation_sessions_project').on(t.projectId, t.createdAt),
    check('estimation_sessions_status_check', sql`${t.status} IN ('ACTIVE', 'FINALIZED')`),
  ],
)

/** value: 0 = 未提出（参加のみ）、正の数 = 見積もり日数 */
export const estimates = sqliteTable(
  'estimates',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => estimationSessions.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    value: real('value').notNull().default(0),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [unique().on(t.sessionId, t.userId), index('idx_estimates_user').on(t.userId)],
)

export type User = typeof users.$inferSelect
export type Passkey = typeof passkeys.$inferSelect
export type Project = typeof projects.$inferSelect
export type EstimationSession = typeof estimationSessions.$inferSelect
