import { Hono } from 'hono'
import type { FC } from 'hono/jsx'
import { getMemberRole, listProjectsForUser, type ProjectSummary } from '../db/projects'
import { createSession, deleteSession, listJoinedSessions, listOwnedSessions } from '../db/sessions'
import type { AppEnv } from '../env'
import { render } from '../lib/render'
import { LIMITS, safeRedirectPath, validateSessionName } from '../lib/validation'
import { requireUser, setFlash } from '../middleware/auth'
import { canControlSession, loadSession } from '../services/room'
import { Alert, EmptyState, Field, PageHead, SessionList } from '../views/components'

export const sessionRoutes = new Hono<AppEnv>()

sessionRoutes.use('/sessions', requireUser)
sessionRoutes.use('/sessions/*', requireUser)

sessionRoutes.get('/sessions', async (c) => {
  const user = c.get('user')!
  const [owned, joined] = await Promise.all([listOwnedSessions(c.env.DB, user.id), listJoinedSessions(c.env.DB, user.id)])
  return render(
    c,
    { title: 'セッション一覧' },
    <div class="container stack-lg">
      <PageHead
        title="セッション一覧"
        back={{ href: '/mypage', label: 'マイページ' }}
        actions={
          <a href="/sessions/new" class="btn btn-primary">
            ＋ 新しいセッション
          </a>
        }
      />
      <section class="card stack">
        <h2>作成したセッション</h2>
        {owned.length > 0 ? (
          <SessionList sessions={owned} deletableBy={user.id} redirectTo="/sessions" />
        ) : (
          <EmptyState title="まだセッションがありません" />
        )}
      </section>
      <section class="card stack">
        <h2>参加したセッション</h2>
        {joined.length > 0 ? <SessionList sessions={joined} /> : <p class="muted small">参加したセッションはありません。</p>}
      </section>
    </div>,
  )
})

const NewSessionPage: FC<{ projects: ProjectSummary[]; projectId?: string; error?: string; name?: string }> = (p) => (
  <div class="container narrow stack-lg">
    <PageHead title="新しいセッション" back={{ href: '/mypage', label: 'マイページ' }} />
    <div class="card">
      {p.error && <Alert>{p.error}</Alert>}
      <form method="post" action="/sessions/new" class="stack">
        <Field label="セッション名（任意）" htmlFor="name" help="例: ログイン画面のリニューアル">
          <input id="name" name="name" class="input" maxlength={LIMITS.sessionName} value={p.name ?? ''} autofocus />
        </Field>
        {p.projects.length > 0 && (
          <Field label="プロジェクト（任意）" htmlFor="projectId">
            <select id="projectId" name="projectId" class="input">
              <option value="">プロジェクトに属さない</option>
              {p.projects.map((proj) => (
                <option value={proj.id} selected={proj.id === p.projectId}>
                  {proj.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        <button type="submit" class="btn btn-primary btn-block">
          作成してルームに入る
        </button>
      </form>
    </div>
  </div>
)

sessionRoutes.get('/sessions/new', async (c) => {
  const user = c.get('user')!
  const projects = user.isGuest ? [] : await listProjectsForUser(c.env.DB, user.id)
  return render(c, { title: '新しいセッション' }, <NewSessionPage projects={projects} projectId={c.req.query('projectId')} />)
})

sessionRoutes.post('/sessions/new', async (c) => {
  const user = c.get('user')!
  const db = c.env.DB
  const form = await c.req.parseBody()
  const name = validateSessionName(form.name)
  const projectId = typeof form.projectId === 'string' && form.projectId ? form.projectId : null

  const fail = async (error: string) => {
    const projects = user.isGuest ? [] : await listProjectsForUser(db, user.id)
    return render(
      c,
      { title: '新しいセッション', status: 400 },
      <NewSessionPage projects={projects} projectId={projectId ?? undefined} error={error} name={String(form.name ?? '')} />,
    )
  }

  if (!name.ok) return fail(name.error)
  if (projectId) {
    if (user.isGuest || !(await getMemberRole(db, projectId, user.id))) {
      return fail('このプロジェクトにセッションを作成する権限がありません')
    }
  }
  const session = await createSession(db, { name: name.value, ownerId: user.id, projectId })
  setFlash(c, 'success', 'セッションを作成しました。URLを共有してメンバーを招待しましょう')
  return c.redirect(`/estimate/${session.share_token}`)
})

sessionRoutes.post('/sessions/:shareToken/delete', async (c) => {
  const user = c.get('user')!
  const form = await c.req.parseBody()
  const redirectTo = safeRedirectPath(form.redirectTo)
  const session = await loadSession(c.env.DB, c.req.param('shareToken'))
  if (!session) {
    setFlash(c, 'error', 'セッションが見つかりません')
  } else if (!canControlSession(session, user.id)) {
    setFlash(c, 'error', 'このセッションを削除する権限がありません')
  } else {
    await deleteSession(c.env.DB, session.id)
    setFlash(c, 'success', 'セッションを削除しました')
  }
  return c.redirect(redirectTo)
})
