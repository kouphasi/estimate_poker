import { Hono } from 'hono'
import type { FC } from 'hono/jsx'
import { updateNickname } from '../db/users'
import type { AppEnv } from '../env'
import { render } from '../lib/render'
import { LIMITS, safeRedirectPath, validateNickname } from '../lib/validation'
import { requireAccount, setFlash, signOut } from '../middleware/auth'
import { Alert, CallbackField, Field } from '../views/components'
import { PasskeyLoginButton, PasskeyScript, PasskeySignupButton, PasskeyUnsupported } from '../views/passkeys'

// ログイン・新規登録はパスキーのみ。WebAuthn のやり取りは routes/passkey.ts

export const authRoutes = new Hono<AppEnv>()

const withCallback = (path: string, callbackUrl?: string) =>
  callbackUrl ? `${path}?callbackUrl=${encodeURIComponent(callbackUrl)}` : path

// ---------------------------------------------------------------- ログイン

const LoginPage: FC<{ callbackUrl?: string; isGuest: boolean }> = (p) => (
  <div class="auth-wrap">
    <div class="card auth-card">
      <h1>ログイン</h1>
      <p class="muted">パスキー（指紋・顔認証・端末のPIN）でログインします。アカウントでログインするとプロジェクト機能が使えます。</p>
      {p.isGuest && (
        <Alert type="info">ゲストとして作成したセッションや見積もりは、ログインしたアカウントに引き継がれます。</Alert>
      )}
      <PasskeyUnsupported />
      <PasskeyLoginButton callbackUrl={p.callbackUrl} />
      <p class="auth-foot">
        アカウントをお持ちでない方は <a href={withCallback('/register', p.callbackUrl)}>新規登録</a>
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
    <LoginPage callbackUrl={callbackUrl} isGuest={Boolean(user?.isGuest)} />,
  )
})

// ---------------------------------------------------------------- 新規登録

const RegisterPage: FC<{ nickname?: string; callbackUrl?: string; isGuest: boolean }> = (p) => (
  <div class="auth-wrap">
    <div class="card auth-card">
      <h1>新規登録</h1>
      <p class="muted">パスキーでアカウントを作成します。プロジェクトの作成・共有ができるようになります。</p>
      {p.isGuest && <Alert type="info">現在のゲストユーザーで作成したセッションはそのまま引き継がれます。</Alert>}
      <PasskeyUnsupported />
      <div class="stack">
        <Field label="ニックネーム" htmlFor="nickname" help="任意。空欄なら登録後に設定します">
          <input id="nickname" name="nickname" class="input" maxlength={LIMITS.nickname} autocomplete="nickname" value={p.nickname ?? ''} />
        </Field>
        <PasskeySignupButton callbackUrl={p.callbackUrl} />
      </div>
      <p class="auth-foot">
        既にアカウントをお持ちの方は <a href={withCallback('/login', p.callbackUrl)}>ログイン</a>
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
    { title: '新規登録', head: <PasskeyScript /> },
    <RegisterPage callbackUrl={callbackUrl} isGuest={Boolean(user?.isGuest)} nickname={user?.nickname} />,
  )
})

// ---------------------------------------------------------------- ログアウト

authRoutes.post('/logout', async (c) => {
  await signOut(c)
  setFlash(c, 'info', 'ログアウトしました')
  return c.redirect('/')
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
