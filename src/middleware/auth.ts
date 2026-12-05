import type { Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { createMiddleware } from 'hono/factory'
import { createDb } from '../db/client'
import { createAuthSession, deleteAuthSession, findUserBySessionToken, SESSION_TTL_MS } from '../db/authSessions'
import type { AppEnv, Flash } from '../env'

export const SESSION_COOKIE = 'ep_session'
const FLASH_COOKIE = 'ep_flash'

function isSecure(c: Context): boolean {
  return new URL(c.req.url).protocol === 'https:'
}

/** リクエストごとに Drizzle クライアントを用意する */
export const withDb = createMiddleware<AppEnv>(async (c, next) => {
  c.set('db', createDb(c.env.DB))
  await next()
})

/** Cookie のセッショントークンから現在のユーザーを読み込む */
export const loadUser = createMiddleware<AppEnv>(async (c, next) => {
  const token = getCookie(c, SESSION_COOKIE)
  const user = token ? await findUserBySessionToken(c.get('db'), token) : null
  if (token && !user) deleteCookie(c, SESSION_COOKIE, { path: '/' })
  c.set('user', user)
  await next()
})

/** 1回だけ表示するメッセージ（PRGパターン用） */
export const loadFlash = createMiddleware<AppEnv>(async (c, next) => {
  const raw = getCookie(c, FLASH_COOKIE)
  let flash: Flash | null = null
  if (raw) {
    try {
      flash = JSON.parse(decodeURIComponent(raw)) as Flash
    } catch {
      flash = null
    }
    deleteCookie(c, FLASH_COOKIE, { path: '/' })
  }
  c.set('flash', flash)
  await next()
})

export function setFlash(c: Context, type: Flash['type'], message: string): void {
  setCookie(c, FLASH_COOKIE, encodeURIComponent(JSON.stringify({ type, message })), {
    path: '/',
    httpOnly: true,
    sameSite: 'Lax',
    secure: isSecure(c),
    maxAge: 60,
  })
}

/** ログインさせる（新しいセッションを発行して Cookie に保存） */
export async function signIn(c: Context<AppEnv>, userId: string): Promise<void> {
  const old = getCookie(c, SESSION_COOKIE)
  if (old) await deleteAuthSession(c.var.db, old)
  const token = await createAuthSession(c.var.db, userId)
  setCookie(c, SESSION_COOKIE, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'Lax',
    secure: isSecure(c),
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  })
}

export async function signOut(c: Context<AppEnv>): Promise<void> {
  const token = getCookie(c, SESSION_COOKIE)
  if (token) await deleteAuthSession(c.var.db, token)
  deleteCookie(c, SESSION_COOKIE, { path: '/' })
}

function currentPath(c: Context): string {
  const url = new URL(c.req.url)
  return url.pathname + url.search
}

/** ログイン必須（ゲスト可）。未ログインならトップへ */
export const requireUser = createMiddleware<AppEnv>(async (c, next) => {
  if (!c.get('user')) {
    return c.redirect(`/?callbackUrl=${encodeURIComponent(currentPath(c))}`)
  }
  await next()
})

/** アカウント必須（ゲスト不可）。プロジェクト機能用 */
export const requireAccount = createMiddleware<AppEnv>(async (c, next) => {
  const user = c.get('user')
  if (!user || user.isGuest) {
    if (user?.isGuest) setFlash(c, 'info', 'この機能を使うにはアカウント登録またはログインが必要です')
    return c.redirect(`/login?callbackUrl=${encodeURIComponent(currentPath(c))}`)
  }
  await next()
})
