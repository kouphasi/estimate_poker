import { Hono } from 'hono'
import { csrf } from 'hono/csrf'
import { HTTPException } from 'hono/http-exception'
import { secureHeaders } from 'hono/secure-headers'
import { deleteExpiredAuthSessions } from './db/authSessions'
import { createDb } from './db/client'
import { deleteExpiredChallenges } from './db/passkeys'
import type { AppEnv } from './env'
import { render } from './lib/render'
import { loadFlash, loadUser, withDb } from './middleware/auth'
import { apiRoutes } from './routes/api'
import { authRoutes } from './routes/auth'
import { estimateRoutes } from './routes/estimate'
import { homeRoutes } from './routes/home'
import { passkeyRoutes } from './routes/passkey'
import { projectRoutes } from './routes/projects'
import { sessionRoutes } from './routes/sessions'
import { EmptyState } from './views/components'

const app = new Hono<AppEnv>()

app.use(secureHeaders({ crossOriginEmbedderPolicy: false }))
// フォーム送信のクロスサイトリクエストを拒否（Origin ヘッダを検証）
app.use(csrf())
app.use(withDb)
app.use(loadUser)
app.use(loadFlash)

app.get('/healthz', (c) => c.text('ok'))

app.route('/', homeRoutes)
app.route('/', authRoutes)
app.route('/', passkeyRoutes)
app.route('/', sessionRoutes)
app.route('/', estimateRoutes)
app.route('/', projectRoutes)
app.route('/api', apiRoutes)

app.notFound((c) =>
  render(
    c,
    { title: 'ページが見つかりません', status: 404 },
    <div class="container narrow">
      <EmptyState title="ページが見つかりません">
        <a href="/" class="btn btn-secondary btn-sm">
          トップへ戻る
        </a>
      </EmptyState>
    </div>,
  ),
)

app.onError((err, c) => {
  if (err instanceof HTTPException) return err.getResponse()
  console.error('Unhandled error', { path: c.req.path, error: err })
  if (c.req.path.startsWith('/api/')) return c.json({ error: 'サーバーエラーが発生しました' }, 500)
  return render(
    c,
    { title: 'エラー', status: 500 },
    <div class="container narrow">
      <EmptyState title="エラーが発生しました。時間をおいて再度お試しください。">
        <a href="/" class="btn btn-secondary btn-sm">
          トップへ戻る
        </a>
      </EmptyState>
    </div>,
  )
})

export default {
  fetch: app.fetch,
  // 期限切れのログインセッションとパスキーのチャレンジを毎日掃除（wrangler.jsonc の triggers.crons で有効化）
  async scheduled(_event, env, ctx) {
    const db = createDb(env.DB)
    ctx.waitUntil(Promise.all([deleteExpiredAuthSessions(db), deleteExpiredChallenges(db)]))
  },
} satisfies ExportedHandler<AppEnv['Bindings']>

export { app }
