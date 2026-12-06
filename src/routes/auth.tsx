import { Hono } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import type { FC } from 'hono/jsx'
import {
  createAccountUser,
  createGuestUser,
  findUserByEmail,
  findUserByOAuthAccount,
  linkOAuthAccount,
  mergeGuestInto,
  updateNickname,
  updatePasswordHash,
  upgradeGuestUser,
} from '../db/users'
import type { AppEnv } from '../env'
import { hashPassword, randomToken, verifyPassword } from '../lib/crypto'
import { appOrigin, render } from '../lib/render'
import { LIMITS, safeRedirectPath, validateEmail, validateNickname, validatePassword } from '../lib/validation'
import { requireAccount, setFlash, signIn, signOut } from '../middleware/auth'
import { Alert, CallbackField, Field } from '../views/components'
import { PasskeyLoginButton, PasskeyScript } from '../views/passkeys'

export const authRoutes = new Hono<AppEnv>()

const googleEnabled = (env: AppEnv['Bindings']) => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET)

const GoogleButton: FC<{ callbackUrl?: string }> = ({ callbackUrl }) => (
  <a
    href={`/auth/google${callbackUrl ? `?callbackUrl=${encodeURIComponent(callbackUrl)}` : ''}`}
    class="btn btn-secondary btn-block btn-google"
  >
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.27-4.74 3.27-8.1z" />
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23z" />
      <path fill="#FBBC05" d="M5.84 14.09A6.6 6.6 0 0 1 5.49 12c0-.73.13-1.43.35-2.09V7.07H2.18A11 11 0 0 0 1 12c0 1.78.43 3.45 1.18 4.93l3.66-2.84z" />
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1A11 11 0 0 0 2.18 7.07l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38z" />
    </svg>
    Googleで続ける
  </a>
)

const Divider: FC = () => (
  <div class="divider">
    <span>または</span>
  </div>
)

// ---------------------------------------------------------------- ログイン

const LoginPage: FC<{ error?: string; email?: string; callbackUrl?: string; google: boolean; isGuest: boolean }> = (p) => (
  <div class="auth-wrap">
    <div class="card auth-card">
      <h1>ログイン</h1>
      <p class="muted">アカウントでログインするとプロジェクト機能が使えます。</p>
      {p.isGuest && (
        <Alert type="info">ゲストとして作成したセッションや見積もりは、ログインしたアカウントに引き継がれます。</Alert>
      )}
      {p.error && <Alert>{p.error}</Alert>}
      <form method="post" action="/login" class="stack">
        <CallbackField value={p.callbackUrl} />
        <Field label="メールアドレス" htmlFor="email">
          <input id="email" name="email" type="email" class="input" required autocomplete="email webauthn" value={p.email ?? ''} />
        </Field>
        <Field label="パスワード" htmlFor="password">
          <input id="password" name="password" type="password" class="input" required autocomplete="current-password" />
        </Field>
        <button type="submit" class="btn btn-primary btn-block">
          ログイン
        </button>
      </form>
      <Divider />
      <PasskeyLoginButton callbackUrl={p.callbackUrl} />
      {p.google && <GoogleButton callbackUrl={p.callbackUrl} />}
      <p class="auth-foot">
        アカウントをお持ちでない方は{' '}
        <a href={`/register${p.callbackUrl ? `?callbackUrl=${encodeURIComponent(p.callbackUrl)}` : ''}`}>新規登録</a>
      </p>
    </div>
  </div>
)

authRoutes.get('/login', (c) => {
  const user = c.get('user')
  const callbackUrl = c.req.query('callbackUrl')
  if (user && !user.isGuest) return c.redirect(safeRedirectPath(callbackUrl))
  return render(
    c,
    { title: 'ログイン', head: <PasskeyScript /> },
    <LoginPage callbackUrl={callbackUrl} google={googleEnabled(c.env)} isGuest={Boolean(user?.isGuest)} />,
  )
})

authRoutes.post('/login', async (c) => {
  const form = await c.req.parseBody()
  const callbackUrl = typeof form.callbackUrl === 'string' ? form.callbackUrl : undefined
  const email = typeof form.email === 'string' ? form.email.trim().toLowerCase() : ''
  const password = typeof form.password === 'string' ? form.password : ''
  const current = c.get('user')

  const fail = (error: string) =>
    render(
      c,
      { title: 'ログイン', status: 401, head: <PasskeyScript /> },
      <LoginPage error={error} email={email} callbackUrl={callbackUrl} google={googleEnabled(c.env)} isGuest={Boolean(current?.isGuest)} />,
    )

  if (!email || !password) return fail('メールアドレスとパスワードを入力してください')

  const user = await findUserByEmail(c.var.db, email)
  if (!user?.passwordHash) return fail('メールアドレスまたはパスワードが正しくありません')
  const { ok, needsRehash } = await verifyPassword(password, user.passwordHash)
  if (!ok) return fail('メールアドレスまたはパスワードが正しくありません')
  if (needsRehash) await updatePasswordHash(c.var.db, user.id, await hashPassword(password))

  if (current?.isGuest) await mergeGuestInto(c.var.db, current.id, user.id)
  await signIn(c, user.id)
  setFlash(c, 'success', `おかえりなさい、${user.nickname}さん`)
  return c.redirect(safeRedirectPath(callbackUrl))
})

// ---------------------------------------------------------------- 新規登録

const RegisterPage: FC<{
  error?: string
  values?: { email?: string; nickname?: string }
  callbackUrl?: string
  google: boolean
  isGuest: boolean
}> = (p) => (
  <div class="auth-wrap">
    <div class="card auth-card">
      <h1>新規登録</h1>
      <p class="muted">プロジェクトの作成・共有ができるようになります。</p>
      {p.isGuest && <Alert type="info">現在のゲストユーザーで作成したセッションはそのまま引き継がれます。</Alert>}
      {p.error && <Alert>{p.error}</Alert>}
      <form method="post" action="/register" class="stack">
        <CallbackField value={p.callbackUrl} />
        <Field label="ニックネーム" htmlFor="nickname">
          <input id="nickname" name="nickname" class="input" required maxlength={LIMITS.nickname} autocomplete="nickname" value={p.values?.nickname ?? ''} />
        </Field>
        <Field label="メールアドレス" htmlFor="email">
          <input id="email" name="email" type="email" class="input" required autocomplete="email" value={p.values?.email ?? ''} />
        </Field>
        <Field label="パスワード" htmlFor="password" help={`${LIMITS.passwordMin}文字以上`}>
          <input id="password" name="password" type="password" class="input" required minlength={LIMITS.passwordMin} autocomplete="new-password" />
        </Field>
        <Field label="パスワード（確認）" htmlFor="passwordConfirm">
          <input id="passwordConfirm" name="passwordConfirm" type="password" class="input" required minlength={LIMITS.passwordMin} autocomplete="new-password" />
        </Field>
        <button type="submit" class="btn btn-primary btn-block">
          登録する
        </button>
      </form>
      {p.google && (
        <>
          <Divider />
          <GoogleButton callbackUrl={p.callbackUrl} />
        </>
      )}
      <p class="auth-foot">
        既にアカウントをお持ちの方は{' '}
        <a href={`/login${p.callbackUrl ? `?callbackUrl=${encodeURIComponent(p.callbackUrl)}` : ''}`}>ログイン</a>
      </p>
    </div>
  </div>
)

authRoutes.get('/register', (c) => {
  const user = c.get('user')
  const callbackUrl = c.req.query('callbackUrl')
  if (user && !user.isGuest) return c.redirect(safeRedirectPath(callbackUrl))
  return render(
    c,
    { title: '新規登録' },
    <RegisterPage
      callbackUrl={callbackUrl}
      google={googleEnabled(c.env)}
      isGuest={Boolean(user?.isGuest)}
      values={{ nickname: user?.nickname }}
    />,
  )
})

authRoutes.post('/register', async (c) => {
  const form = await c.req.parseBody()
  const callbackUrl = typeof form.callbackUrl === 'string' ? form.callbackUrl : undefined
  const current = c.get('user')
  const values = {
    email: typeof form.email === 'string' ? form.email : '',
    nickname: typeof form.nickname === 'string' ? form.nickname : '',
  }
  const fail = (error: string) =>
    render(
      c,
      { title: '新規登録', status: 400 },
      <RegisterPage error={error} values={values} callbackUrl={callbackUrl} google={googleEnabled(c.env)} isGuest={Boolean(current?.isGuest)} />,
    )

  const nickname = validateNickname(form.nickname)
  if (!nickname.ok) return fail(nickname.error)
  const email = validateEmail(form.email)
  if (!email.ok) return fail(email.error)
  const password = validatePassword(form.password)
  if (!password.ok) return fail(password.error)
  if (form.password !== form.passwordConfirm) return fail('パスワードが一致しません')

  if (await findUserByEmail(c.var.db, email.value)) return fail('このメールアドレスは既に登録されています')

  const passwordHash = await hashPassword(password.value)
  let userId: string
  if (current?.isGuest) {
    // ゲストをそのままアカウントに昇格
    await upgradeGuestUser(c.var.db, current.id, { email: email.value, passwordHash, nickname: nickname.value })
    userId = current.id
  } else {
    const user = await createAccountUser(c.var.db, { email: email.value, passwordHash, nickname: nickname.value })
    userId = user.id
  }
  await signIn(c, userId)
  setFlash(c, 'success', 'アカウントを登録しました')
  return c.redirect(safeRedirectPath(callbackUrl))
})

// ---------------------------------------------------------------- ゲスト / ログアウト

authRoutes.post('/auth/guest', async (c) => {
  const form = await c.req.parseBody()
  const callbackUrl = typeof form.callbackUrl === 'string' ? form.callbackUrl : undefined
  const nickname = validateNickname(form.nickname)
  if (!nickname.ok) {
    setFlash(c, 'error', nickname.error)
    return c.redirect(callbackUrl ? `/?callbackUrl=${encodeURIComponent(callbackUrl)}` : '/')
  }
  const user = await createGuestUser(c.var.db, nickname.value)
  await signIn(c, user.id)
  setFlash(c, 'success', `ようこそ、${user.nickname}さん`)
  return c.redirect(safeRedirectPath(callbackUrl))
})

authRoutes.post('/logout', async (c) => {
  await signOut(c)
  setFlash(c, 'info', 'ログアウトしました')
  return c.redirect('/')
})

// ---------------------------------------------------------------- Google OAuth

const OAUTH_COOKIE = 'ep_oauth'

authRoutes.get('/auth/google', (c) => {
  if (!googleEnabled(c.env)) return c.notFound()
  const state = randomToken(24)
  const callbackUrl = safeRedirectPath(c.req.query('callbackUrl'))
  setCookie(c, OAUTH_COOKIE, JSON.stringify({ state, callbackUrl }), {
    path: '/auth/google',
    httpOnly: true,
    sameSite: 'Lax',
    secure: new URL(c.req.url).protocol === 'https:',
    maxAge: 600,
  })
  const params = new URLSearchParams({
    client_id: c.env.GOOGLE_CLIENT_ID!,
    redirect_uri: `${appOrigin(c)}/auth/google/callback`,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account',
  })
  return c.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`)
})

type GoogleUserInfo = { sub: string; email?: string; email_verified?: boolean; name?: string }

authRoutes.get('/auth/google/callback', async (c) => {
  if (!googleEnabled(c.env)) return c.notFound()
  const raw = getCookie(c, OAUTH_COOKIE)
  deleteCookie(c, OAUTH_COOKIE, { path: '/auth/google' })
  let saved: { state: string; callbackUrl: string } | null = null
  try {
    saved = raw ? JSON.parse(raw) : null
  } catch {
    saved = null
  }
  const code = c.req.query('code')
  if (!saved || !code || c.req.query('state') !== saved.state) {
    setFlash(c, 'error', 'Googleログインに失敗しました。もう一度お試しください')
    return c.redirect('/login')
  }

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: c.env.GOOGLE_CLIENT_ID!,
      client_secret: c.env.GOOGLE_CLIENT_SECRET!,
      redirect_uri: `${appOrigin(c)}/auth/google/callback`,
      grant_type: 'authorization_code',
    }),
  })
  if (!tokenRes.ok) {
    console.error('Google token exchange failed', tokenRes.status, await tokenRes.text())
    setFlash(c, 'error', 'Googleログインに失敗しました')
    return c.redirect('/login')
  }
  const { access_token } = (await tokenRes.json()) as { access_token: string }
  const infoRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${access_token}` },
  })
  if (!infoRes.ok) {
    setFlash(c, 'error', 'Googleアカウント情報を取得できませんでした')
    return c.redirect('/login')
  }
  const info = (await infoRes.json()) as GoogleUserInfo
  const db = c.var.db
  const email = info.email_verified && info.email ? info.email.toLowerCase() : null

  let user = await findUserByOAuthAccount(db, 'google', info.sub)
  if (!user && email) {
    // 同じメールアドレスの既存アカウントにリンク
    user = await findUserByEmail(db, email)
    if (user) await linkOAuthAccount(db, user.id, 'google', info.sub)
  }
  if (!user) {
    const nickname = (info.name ?? '').trim().slice(0, LIMITS.nickname)
    user = await createAccountUser(db, { email, passwordHash: null, nickname })
    await linkOAuthAccount(db, user.id, 'google', info.sub)
  }

  const current = c.get('user')
  if (current?.isGuest) await mergeGuestInto(db, current.id, user.id)
  await signIn(c, user.id)

  if (!user.nickname) {
    return c.redirect(`/setup-nickname?callbackUrl=${encodeURIComponent(saved.callbackUrl)}`)
  }
  setFlash(c, 'success', `ようこそ、${user.nickname}さん`)
  return c.redirect(saved.callbackUrl)
})

// ---------------------------------------------------------------- ニックネーム設定

const SetupNicknamePage: FC<{ error?: string; callbackUrl?: string; nickname?: string }> = (p) => (
  <div class="auth-wrap">
    <div class="card auth-card">
      <h1>ニックネームを設定</h1>
      <p class="muted">見積もりセッションで他の参加者に表示される名前です。</p>
      {p.error && <Alert>{p.error}</Alert>}
      <form method="post" action="/setup-nickname" class="stack">
        <CallbackField value={p.callbackUrl} />
        <Field label="ニックネーム" htmlFor="nickname">
          <input id="nickname" name="nickname" class="input" required maxlength={LIMITS.nickname} value={p.nickname ?? ''} autofocus />
        </Field>
        <button type="submit" class="btn btn-primary btn-block">
          設定する
        </button>
      </form>
    </div>
  </div>
)

authRoutes.get('/setup-nickname', requireAccount, (c) =>
  render(c, { title: 'ニックネーム設定' }, <SetupNicknamePage callbackUrl={c.req.query('callbackUrl')} nickname={c.get('user')!.nickname} />),
)

authRoutes.post('/setup-nickname', requireAccount, async (c) => {
  const form = await c.req.parseBody()
  const callbackUrl = typeof form.callbackUrl === 'string' ? form.callbackUrl : undefined
  const nickname = validateNickname(form.nickname)
  if (!nickname.ok) {
    return render(c, { title: 'ニックネーム設定', status: 400 }, <SetupNicknamePage error={nickname.error} callbackUrl={callbackUrl} />)
  }
  await updateNickname(c.var.db, c.get('user')!.id, nickname.value)
  setFlash(c, 'success', 'ニックネームを設定しました')
  return c.redirect(safeRedirectPath(callbackUrl))
})
