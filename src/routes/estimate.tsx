import { Hono } from 'hono'
import { raw } from 'hono/html'
import type { FC } from 'hono/jsx'
import { ensureParticipant } from '../db/sessions'
import { createGuestUser } from '../db/users'
import type { AppEnv } from '../env'
import { appOrigin, render } from '../lib/render'
import { LIMITS, validateNickname } from '../lib/validation'
import { setFlash, signIn } from '../middleware/auth'
import { buildRoomState, loadSession, type LoadedSession } from '../services/room'
import { Alert, Field } from '../views/components'

export const estimateRoutes = new Hono<AppEnv>()

/** JSON を <script> 内に安全に埋め込む */
function jsonForScript(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
}

const OgpHead: FC<{ session: LoadedSession; url: string }> = ({ session, url }) => {
  const title = session.name ? `${session.name} | 見積もりセッション` : '見積もりセッションへの招待'
  const description = 'Estimate Poker で一緒に工数を見積もりましょう。リンクを開くだけで参加できます。'
  return (
    <>
      <meta property="og:type" content="website" />
      <meta property="og:title" content={title} />
      <meta property="og:description" content={description} />
      <meta property="og:url" content={url} />
      <meta property="og:site_name" content="Estimate Poker" />
      <meta name="twitter:card" content="summary" />
      <meta name="twitter:title" content={title} />
      <meta name="twitter:description" content={description} />
    </>
  )
}

const JoinPage: FC<{ session: LoadedSession; error?: string }> = ({ session, error }) => {
  const callback = encodeURIComponent(`/estimate/${session.share_token}`)
  return (
    <div class="auth-wrap">
      <div class="card auth-card">
        <p class="eyebrow">見積もりセッションに招待されています</p>
        <h1>{session.name || '見積もりセッション'}</h1>
        {session.project_name && <p class="muted">プロジェクト: {session.project_name}</p>}
        {error && <Alert>{error}</Alert>}
        <form method="post" action={`/estimate/${session.share_token}/join`} class="stack">
          <Field label="ニックネーム" htmlFor="nickname">
            <input id="nickname" name="nickname" class="input" required maxlength={LIMITS.nickname} placeholder="例: たなか" autofocus />
          </Field>
          <button type="submit" class="btn btn-primary btn-block">
            ゲストとして参加
          </button>
        </form>
        <div class="divider">
          <span>または</span>
        </div>
        <div class="button-row">
          <a href={`/login?callbackUrl=${callback}`} class="btn btn-secondary">
            ログインして参加
          </a>
          <a href={`/register?callbackUrl=${callback}`} class="btn btn-secondary">
            新規登録して参加
          </a>
        </div>
      </div>
    </div>
  )
}

const NotFoundSession: FC = () => (
  <div class="auth-wrap">
    <div class="card auth-card center">
      <div class="big-emoji" aria-hidden="true">
        🃏
      </div>
      <h1>セッションが見つかりません</h1>
      <p class="muted">URLが間違っているか、セッションが削除された可能性があります。</p>
      <a href="/" class="btn btn-primary">
        トップへ
      </a>
    </div>
  </div>
)

estimateRoutes.get('/estimate/:shareToken', async (c) => {
  const db = c.env.DB
  const session = await loadSession(db, c.req.param('shareToken'))
  if (!session) return render(c, { title: 'セッションが見つかりません', status: 404 }, <NotFoundSession />)

  const url = `${appOrigin(c)}/estimate/${session.share_token}`
  const head = <OgpHead session={session} url={url} />
  const user = c.get('user')
  if (!user) {
    return render(c, { title: session.name ?? '見積もりセッション', head }, <JoinPage session={session} />)
  }

  await ensureParticipant(db, session.id, user.id)
  const state = await buildRoomState(db, session, user)

  return render(
    c,
    { title: session.name ?? '見積もりセッション', head, bodyClass: 'page-room' },
    <>
      <div id="room-root" data-share-url={url}>
        <div class="container room-loading">
          <div class="spinner" aria-hidden="true" />
          <p class="muted">読み込み中...</p>
        </div>
      </div>
      <script id="room-data" type="application/json">
        {raw(jsonForScript(state))}
      </script>
      <script type="module" src="/static/room.js"></script>
    </>,
  )
})

estimateRoutes.post('/estimate/:shareToken/join', async (c) => {
  const db = c.env.DB
  const session = await loadSession(db, c.req.param('shareToken'))
  if (!session) return render(c, { title: 'セッションが見つかりません', status: 404 }, <NotFoundSession />)

  let user = c.get('user')
  if (!user) {
    const form = await c.req.parseBody()
    const nickname = validateNickname(form.nickname)
    if (!nickname.ok) {
      return render(c, { title: session.name ?? '見積もりセッション', status: 400 }, <JoinPage session={session} error={nickname.error} />)
    }
    const created = await createGuestUser(db, nickname.value)
    await signIn(c, created.id)
    user = { id: created.id, nickname: created.nickname, email: null, isGuest: true }
    setFlash(c, 'success', `${created.nickname}さんとして参加しました`)
  }
  await ensureParticipant(db, session.id, user.id)
  return c.redirect(`/estimate/${session.share_token}`)
})
