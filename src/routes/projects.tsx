import { Hono, type Context } from 'hono'
import type { FC } from 'hono/jsx'
import {
  approveJoinRequest,
  createJoinRequest,
  createProject,
  deleteProject,
  findJoinRequestStatus,
  findProject,
  findProjectByInviteToken,
  getInviteToken,
  getMemberRole,
  listMembers,
  listPendingJoinRequests,
  listProjectsForUser,
  regenerateInviteToken,
  rejectJoinRequest,
  removeMember,
  updateProject,
  type ProjectRow,
  type Role,
} from '../db/projects'
import { createSession, listProjectSessions } from '../db/sessions'
import type { AppEnv } from '../env'
import { appOrigin, render } from '../lib/render'
import { LIMITS, validateProjectInput, validateSessionName } from '../lib/validation'
import { requireAccount, setFlash } from '../middleware/auth'
import { Alert, EmptyState, Field, formatDate, PageHead, SessionList } from '../views/components'
import { ProjectGrid } from './home'

export const projectRoutes = new Hono<AppEnv>()

projectRoutes.use('/projects', requireAccount)
projectRoutes.use('/projects/*', requireAccount)
projectRoutes.use('/invite/*', requireAccount)

type LoadedProject = { project: ProjectRow & { owner_nickname: string }; role: Role }

/** プロジェクトとメンバー権限を読み込む。見つからない/権限がなければ null */
async function loadProject(c: Context<AppEnv>): Promise<LoadedProject | null> {
  const id = c.req.param('projectId') ?? ''
  const [project, role] = await Promise.all([findProject(c.env.DB, id), getMemberRole(c.env.DB, id, c.get('user')!.id)])
  if (!project || !role) return null
  return { project, role }
}

const ProjectNotFound: FC = () => (
  <div class="container narrow">
    <EmptyState title="プロジェクトが見つからないか、アクセス権がありません">
      <a href="/projects" class="btn btn-secondary btn-sm">
        プロジェクト一覧へ
      </a>
    </EmptyState>
  </div>
)

const notFound = (c: Context<AppEnv>) => render(c, { title: 'プロジェクトが見つかりません', status: 404 }, <ProjectNotFound />)

function ownerOnly(c: Context<AppEnv>, loaded: LoadedProject): boolean {
  if (loaded.role !== 'OWNER') {
    setFlash(c, 'error', 'この操作はプロジェクトのオーナーのみ可能です')
    return false
  }
  return true
}

// ---------------------------------------------------------------- 一覧 / 作成

projectRoutes.get('/projects', async (c) => {
  const projects = await listProjectsForUser(c.env.DB, c.get('user')!.id)
  return render(
    c,
    { title: 'プロジェクト' },
    <div class="container stack-lg">
      <PageHead
        title="プロジェクト"
        subtitle="セッションをプロジェクトごとに整理して、チームで共有できます。"
        back={{ href: '/mypage', label: 'マイページ' }}
        actions={
          <a href="/projects/new" class="btn btn-primary">
            ＋ 新しいプロジェクト
          </a>
        }
      />
      {projects.length > 0 ? (
        <ProjectGrid projects={projects} />
      ) : (
        <EmptyState title="まだプロジェクトがありません">
          <a href="/projects/new" class="btn btn-secondary btn-sm">
            プロジェクトを作成
          </a>
        </EmptyState>
      )}
    </div>,
  )
})

const ProjectForm: FC<{ action: string; submitLabel: string; values?: { name?: string; description?: string | null } }> = ({
  action,
  submitLabel,
  values,
}) => (
  <form method="post" action={action} class="stack">
    <Field label="プロジェクト名" htmlFor="name">
      <input id="name" name="name" class="input" required maxlength={LIMITS.projectName} value={values?.name ?? ''} />
    </Field>
    <Field label="説明（任意）" htmlFor="description">
      <textarea id="description" name="description" class="input" rows={3} maxlength={LIMITS.projectDescription}>
        {values?.description ?? ''}
      </textarea>
    </Field>
    <button type="submit" class="btn btn-primary">
      {submitLabel}
    </button>
  </form>
)

projectRoutes.get('/projects/new', (c) =>
  render(
    c,
    { title: '新しいプロジェクト' },
    <div class="container narrow stack-lg">
      <PageHead title="新しいプロジェクト" back={{ href: '/projects', label: 'プロジェクト一覧' }} />
      <div class="card">
        <ProjectForm action="/projects/new" submitLabel="作成する" />
      </div>
    </div>,
  ),
)

projectRoutes.post('/projects/new', async (c) => {
  const form = await c.req.parseBody()
  const input = validateProjectInput(form.name, form.description)
  if (!input.ok) {
    return render(
      c,
      { title: '新しいプロジェクト', status: 400 },
      <div class="container narrow stack-lg">
        <PageHead title="新しいプロジェクト" back={{ href: '/projects', label: 'プロジェクト一覧' }} />
        <div class="card">
          <Alert>{input.error}</Alert>
          <ProjectForm
            action="/projects/new"
            submitLabel="作成する"
            values={{ name: String(form.name ?? ''), description: String(form.description ?? '') }}
          />
        </div>
      </div>,
    )
  }
  const id = await createProject(c.env.DB, { ownerId: c.get('user')!.id, ...input.value })
  setFlash(c, 'success', 'プロジェクトを作成しました')
  return c.redirect(`/projects/${id}`)
})

// ---------------------------------------------------------------- 詳細

projectRoutes.get('/projects/:projectId', async (c) => {
  const loaded = await loadProject(c)
  if (!loaded) return notFound(c)
  const { project, role } = loaded
  const user = c.get('user')!
  const db = c.env.DB
  const isOwner = role === 'OWNER'

  const [sessions, members, requests, inviteToken] = await Promise.all([
    listProjectSessions(db, project.id),
    listMembers(db, project.id),
    isOwner ? listPendingJoinRequests(db, project.id) : Promise.resolve([]),
    isOwner ? getInviteToken(db, project.id) : Promise.resolve(null),
  ])
  const inviteUrl = inviteToken ? `${appOrigin(c)}/invite/${inviteToken}` : null

  return render(
    c,
    { title: project.name },
    <div class="container stack-lg">
      <PageHead
        title={project.name}
        back={{ href: '/projects', label: 'プロジェクト一覧' }}
        subtitle={
          <>
            <span class={`badge ${isOwner ? 'badge-accent' : 'badge-muted'}`}>{isOwner ? 'オーナー' : 'メンバー'}</span>{' '}
            オーナー: {project.owner_nickname} ・ 作成 {formatDate(project.created_at)}
          </>
        }
      />
      {project.description && <p class="description">{project.description}</p>}

      <div class="layout-sidebar">
        <section class="card stack">
          <div class="section-head">
            <h2>セッション</h2>
            <span class="muted small">{sessions.length}件</span>
          </div>
          <form method="post" action={`/projects/${project.id}/sessions`} class="input-row">
            <label for="session-name" class="sr-only">
              セッション名
            </label>
            <input id="session-name" name="name" class="input" placeholder="新しいセッション名（例: 検索APIの改修）" maxlength={LIMITS.sessionName} />
            <button type="submit" class="btn btn-primary">
              ＋ 作成
            </button>
          </form>
          {sessions.length > 0 ? (
            <SessionList sessions={sessions} deletableBy={user.id} deleteAll={isOwner} showProject={false} redirectTo={`/projects/${project.id}`} />
          ) : (
            <EmptyState title="このプロジェクトにはまだセッションがありません" />
          )}
        </section>

        <aside class="stack">
          <section class="card stack">
            <div class="section-head">
              <h2>メンバー</h2>
              <a href={`/projects/${project.id}/members`} class="btn btn-ghost btn-sm">
                管理
              </a>
            </div>
            <ul class="avatar-list">
              {members.map((m) => (
                <li title={m.nickname}>
                  <span class="avatar">{m.nickname.slice(0, 1)}</span>
                  <span class="clamp-1">{m.nickname}</span>
                  {m.role === 'OWNER' && <span class="badge badge-accent">オーナー</span>}
                </li>
              ))}
            </ul>
          </section>

          {isOwner && (
            <section class="card stack">
              <h2>メンバーを招待</h2>
              {inviteUrl ? (
                <>
                  <div class="copy-field">
                    <input class="input" value={inviteUrl} readonly aria-label="招待URL" />
                    <button type="button" class="btn btn-secondary" data-copy={inviteUrl}>
                      コピー
                    </button>
                  </div>
                  <p class="help">URLを開いたユーザーが参加申請し、あなたが承認するとメンバーになります。</p>
                </>
              ) : (
                <p class="muted small">招待URLを発行して、チームメンバーに共有しましょう。</p>
              )}
              <form
                method="post"
                action={`/projects/${project.id}/invite`}
                data-confirm={inviteUrl ? '招待URLを再発行すると、現在のURLは使えなくなります。よろしいですか？' : undefined}
              >
                <button type="submit" class="btn btn-secondary btn-sm">
                  {inviteUrl ? 'URLを再発行' : '招待URLを発行'}
                </button>
              </form>
            </section>
          )}

          {isOwner && requests.length > 0 && (
            <section class="card stack">
              <h2>
                参加申請 <span class="badge badge-warn">{requests.length}</span>
              </h2>
              <ul class="request-list">
                {requests.map((r) => (
                  <li>
                    <div>
                      <strong>{r.nickname}</strong>
                      <div class="muted small">{r.email}</div>
                    </div>
                    <div class="button-row">
                      <form method="post" action={`/projects/${project.id}/requests/${r.id}/approve`} class="inline">
                        <button type="submit" class="btn btn-primary btn-sm">
                          承認
                        </button>
                      </form>
                      <form method="post" action={`/projects/${project.id}/requests/${r.id}/reject`} class="inline">
                        <button type="submit" class="btn btn-ghost btn-sm">
                          拒否
                        </button>
                      </form>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {isOwner ? (
            <details class="card">
              <summary>プロジェクト設定</summary>
              <div class="stack details-body">
                <ProjectForm action={`/projects/${project.id}/edit`} submitLabel="保存する" values={project} />
                <hr />
                <form
                  method="post"
                  action={`/projects/${project.id}/delete`}
                  data-confirm={`「${project.name}」を削除しますか？配下のセッションもすべて削除されます。`}
                >
                  <button type="submit" class="btn btn-danger btn-block">
                    プロジェクトを削除
                  </button>
                </form>
              </div>
            </details>
          ) : (
            <form method="post" action={`/projects/${project.id}/leave`} data-confirm="このプロジェクトから退出しますか？">
              <button type="submit" class="btn btn-ghost btn-sm btn-danger-text">
                プロジェクトから退出
              </button>
            </form>
          )}
        </aside>
      </div>
    </div>,
  )
})

projectRoutes.post('/projects/:projectId/sessions', async (c) => {
  const loaded = await loadProject(c)
  if (!loaded) return notFound(c)
  const form = await c.req.parseBody()
  const name = validateSessionName(form.name)
  if (!name.ok) {
    setFlash(c, 'error', name.error)
    return c.redirect(`/projects/${loaded.project.id}`)
  }
  const session = await createSession(c.env.DB, { name: name.value, ownerId: c.get('user')!.id, projectId: loaded.project.id })
  setFlash(c, 'success', 'セッションを作成しました')
  return c.redirect(`/estimate/${session.share_token}`)
})

projectRoutes.post('/projects/:projectId/edit', async (c) => {
  const loaded = await loadProject(c)
  if (!loaded) return notFound(c)
  if (!ownerOnly(c, loaded)) return c.redirect(`/projects/${loaded.project.id}`)
  const form = await c.req.parseBody()
  const input = validateProjectInput(form.name, form.description)
  if (!input.ok) {
    setFlash(c, 'error', input.error)
  } else {
    await updateProject(c.env.DB, loaded.project.id, input.value)
    setFlash(c, 'success', 'プロジェクトを更新しました')
  }
  return c.redirect(`/projects/${loaded.project.id}`)
})

projectRoutes.post('/projects/:projectId/delete', async (c) => {
  const loaded = await loadProject(c)
  if (!loaded) return notFound(c)
  if (!ownerOnly(c, loaded)) return c.redirect(`/projects/${loaded.project.id}`)
  await deleteProject(c.env.DB, loaded.project.id)
  setFlash(c, 'success', 'プロジェクトを削除しました')
  return c.redirect('/projects')
})

projectRoutes.post('/projects/:projectId/invite', async (c) => {
  const loaded = await loadProject(c)
  if (!loaded) return notFound(c)
  if (ownerOnly(c, loaded)) {
    await regenerateInviteToken(c.env.DB, loaded.project.id)
    setFlash(c, 'success', '招待URLを発行しました')
  }
  return c.redirect(`/projects/${loaded.project.id}`)
})

projectRoutes.post('/projects/:projectId/requests/:requestId/:action{approve|reject}', async (c) => {
  const loaded = await loadProject(c)
  if (!loaded) return notFound(c)
  if (ownerOnly(c, loaded)) {
    const { requestId, action } = c.req.param()
    const ok =
      action === 'approve'
        ? await approveJoinRequest(c.env.DB, loaded.project.id, requestId)
        : await rejectJoinRequest(c.env.DB, loaded.project.id, requestId)
    if (!ok) setFlash(c, 'error', 'この申請は既に処理されています')
    else setFlash(c, 'success', action === 'approve' ? '参加を承認しました' : '参加申請を拒否しました')
  }
  return c.redirect(`/projects/${loaded.project.id}`)
})

projectRoutes.post('/projects/:projectId/leave', async (c) => {
  const loaded = await loadProject(c)
  if (!loaded) return notFound(c)
  if (loaded.role === 'OWNER') {
    setFlash(c, 'error', 'オーナーはプロジェクトから退出できません')
    return c.redirect(`/projects/${loaded.project.id}`)
  }
  const me = (await listMembers(c.env.DB, loaded.project.id)).find((m) => m.user_id === c.get('user')!.id)
  if (me) await removeMember(c.env.DB, loaded.project.id, me.id)
  setFlash(c, 'success', `「${loaded.project.name}」から退出しました`)
  return c.redirect('/projects')
})

// ---------------------------------------------------------------- メンバー管理

projectRoutes.get('/projects/:projectId/members', async (c) => {
  const loaded = await loadProject(c)
  if (!loaded) return notFound(c)
  const { project, role } = loaded
  const members = await listMembers(c.env.DB, project.id)
  return render(
    c,
    { title: `メンバー - ${project.name}` },
    <div class="container narrow stack-lg">
      <PageHead title="メンバー" subtitle={project.name} back={{ href: `/projects/${project.id}`, label: project.name }} />
      <section class="card">
        <ul class="list">
          {members.map((m) => (
            <li class="list-item">
              <div class="list-main">
                <span class="list-title">
                  <span class="avatar">{m.nickname.slice(0, 1)}</span> {m.nickname}
                </span>
                <span class="list-meta">
                  {role === 'OWNER' && m.email && <span>{m.email}</span>}
                  <span>参加 {formatDate(m.joined_at)}</span>
                </span>
              </div>
              <div class="list-side">
                <span class={`badge ${m.role === 'OWNER' ? 'badge-accent' : 'badge-muted'}`}>{m.role === 'OWNER' ? 'オーナー' : 'メンバー'}</span>
                {role === 'OWNER' && m.role !== 'OWNER' && (
                  <form
                    method="post"
                    action={`/projects/${project.id}/members/${m.id}/remove`}
                    class="inline"
                    data-confirm={`${m.nickname}さんをプロジェクトから削除しますか？`}
                  >
                    <button type="submit" class="btn btn-ghost btn-sm btn-danger-text">
                      削除
                    </button>
                  </form>
                )}
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>,
  )
})

projectRoutes.post('/projects/:projectId/members/:memberId/remove', async (c) => {
  const loaded = await loadProject(c)
  if (!loaded) return notFound(c)
  if (ownerOnly(c, loaded)) {
    const ok = await removeMember(c.env.DB, loaded.project.id, c.req.param('memberId'))
    setFlash(c, ok ? 'success' : 'error', ok ? 'メンバーを削除しました' : 'このメンバーは削除できません')
  }
  return c.redirect(`/projects/${loaded.project.id}/members`)
})

// ---------------------------------------------------------------- 招待URL

const InviteInvalid: FC = () => (
  <div class="auth-wrap">
    <div class="card auth-card center">
      <h1>この招待URLは無効です</h1>
      <p class="muted">URLが再発行された可能性があります。プロジェクトのオーナーに確認してください。</p>
      <a href="/mypage" class="btn btn-primary">
        マイページへ
      </a>
    </div>
  </div>
)

projectRoutes.get('/invite/:token', async (c) => {
  const db = c.env.DB
  const user = c.get('user')!
  const project = await findProjectByInviteToken(db, c.req.param('token'))
  if (!project) return render(c, { title: '無効な招待URL', status: 404 }, <InviteInvalid />)

  const role = await getMemberRole(db, project.id, user.id)
  const requestStatus = role ? null : await findJoinRequestStatus(db, project.id, user.id)

  return render(
    c,
    { title: `${project.name} への招待` },
    <div class="auth-wrap">
      <div class="card auth-card">
        <p class="eyebrow">プロジェクトへの招待</p>
        <h1>{project.name}</h1>
        {project.description && <p class="description">{project.description}</p>}
        <p class="muted small">オーナー: {project.owner_nickname}</p>
        {role ? (
          <>
            <Alert type="success">{role === 'OWNER' ? 'あなたはこのプロジェクトのオーナーです。' : 'すでにメンバーです。'}</Alert>
            <a href={`/projects/${project.id}`} class="btn btn-primary btn-block">
              プロジェクトを開く
            </a>
          </>
        ) : requestStatus === 'PENDING' ? (
          <Alert type="info">参加申請済みです。オーナーの承認をお待ちください。</Alert>
        ) : (
          <form method="post" action={`/invite/${c.req.param('token')}`}>
            <button type="submit" class="btn btn-primary btn-block">
              参加を申請する
            </button>
          </form>
        )}
      </div>
    </div>,
  )
})

projectRoutes.post('/invite/:token', async (c) => {
  const db = c.env.DB
  const user = c.get('user')!
  const token = c.req.param('token')
  const project = await findProjectByInviteToken(db, token)
  if (!project) return render(c, { title: '無効な招待URL', status: 404 }, <InviteInvalid />)

  if (await getMemberRole(db, project.id, user.id)) {
    setFlash(c, 'info', 'すでにこのプロジェクトのメンバーです')
  } else if (await findJoinRequestStatus(db, project.id, user.id)) {
    setFlash(c, 'info', '既に参加申請済みです')
  } else {
    await createJoinRequest(db, project.id, user.id)
    setFlash(c, 'success', '参加を申請しました。オーナーの承認をお待ちください')
  }
  return c.redirect(`/invite/${token}`)
})
