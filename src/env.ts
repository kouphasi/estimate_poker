import type { Db } from './db/client'

export type Bindings = {
  DB: D1Database
  ASSETS: Fetcher
  /** 公開URL（例: https://poker.example.com）。未設定ならリクエストURLから推測 */
  APP_URL?: string
  GOOGLE_CLIENT_ID?: string
  GOOGLE_CLIENT_SECRET?: string
}

export type CurrentUser = {
  id: string
  nickname: string
  email: string | null
  isGuest: boolean
}

export type Flash = { type: 'success' | 'error' | 'info'; message: string }

export type Variables = {
  db: Db
  user: CurrentUser | null
  flash: Flash | null
}

export type AppEnv = { Bindings: Bindings; Variables: Variables }
