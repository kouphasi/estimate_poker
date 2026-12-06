import { Hono } from 'hono'
import type { FC } from 'hono/jsx'
import { listPasskeys } from '../db/passkeys'
import { listProjectsForUser, type ProjectSummary } from '../db/projects'
import { listJoinedSessions, listOwnedSessions } from '../db/sessions'
import { updateNickname } from '../db/users'
import type { AppEnv } from '../env'
import { CARD_OPTIONS } from '../lib/estimate'
import { render } from '../lib/render'
import { LIMITS, safeRedirectPath, validateNickname } from '../lib/validation'
import { requireUser, setFlash } from '../middleware/auth'
import { CallbackField, EmptyState, PageHead, SessionList } from '../views/components'
import { PasskeyScript, PasskeySection } from '../views/passkeys'

export const homeRoutes = new Hono<AppEnv>()

// ---------------------------------------------------------------- ランディング

homeRoutes.get('/', (c) => {
  const callbackUrl = c.req.query('callbackUrl')
  if (c.get('user')) return c.redirect(safeRedirectPath(callbackUrl))

  return render(
    c,
    { bodyClass: 'page-landing' },
    <section class="hero container">
      <div class="hero-copy">
        <p class="eyebrow">Planning Poker for teams</p>
        <h1>
          みんなの見積もりを、
          <br />
          <span class="gradient-text">せーの</span>で出そう。
        </h1>
        <p class="lead">
          カードを選んで一斉に公開するだけ。アンカリングに引っ張られず、チームの本当の見積もりと認識のズレが見えてきます。
        </p>
        <ul class="feature-list">
          <li>URLを共有するだけでメンバーが参加</li>
          <li>平均・中央値・ばらつきを自動で集計</li>
          <li>プロジェクトでセッションを整理・共有</li>
        </ul>
      </div>

      <div class="hero-panel">
        <div class="hero-cards" aria-hidden="true">
          {CARD_OPTIONS.slice(2, 7).map((card, i) => (
            <span class="hero-card" style={`--i:${i}`}>
              {card.label}
            </span>
          ))}
        </div>
        <div class="card start-card">
          <h2>今すぐはじめる</h2>
          <form method="post" action="/auth/guest" class="stack">
            <CallbackField value={callbackUrl} />
            <label for="nickname" class="label">
              ニックネーム
            </label>
            <div class="input-row">
              <input id="nickname" name="nickname" class="input" placeholder="例: たなか" required maxlength={LIMITS.nickname} />
              <button type="submit" class="btn btn-primary">
                ゲストではじめる
              </button>
            </div>
            <p class="help">登録不要。あとからアカウントに引き継げます。</p>
          </form>
          <div class="divider">
            <span>または</span>
          </div>
          <div class="button-row">
            <a href={`/login${callbackUrl ? `?callbackUrl=${encodeURIComponent(callbackUrl)}` : ''}`} class="btn btn-secondary">
              ログイン
            </a>
            <a href={`/register${callbackUrl ? `?callbackUrl=${encodeURIComponent(callbackUrl)}` : ''}`} class="btn btn-secondary">
              新規登録
            </a>
          </div>
        </div>
      </div>
    </section>,
  )
})

// ---------------------------------------------------------------- マイページ

export const ProjectGrid: FC<{ projects: ProjectSummary[] }> = ({ projects }) => (
  <div class="project-grid">
    {projects.map((p) => (
      <a href={`/projects/${p.id}`} class="card project-card">
        <div class="project-card-head">
          <h3 class="clamp-1">{p.name}</h3>
          <span class={`badge ${p.role === 'OWNER' ? 'badge-accent' : 'badge-muted'}`}>{p.role === 'OWNER' ? 'オーナー' : 'メンバー'}</span>
        </div>
        <p class="clamp-2 muted">{p.description || '説明はありません'}</p>
        <div class="project-card-meta">
          <span>セッション {p.sessionCount}</span>
          <span>メンバー {p.memberCount}</span>
          {p.role !== 'OWNER' && <span>オーナー: {p.ownerNickname}</span>}
        </div>
      </a>
    ))}
  </div>
)

homeRoutes.get('/mypage', requireUser, async (c) => {
  const user = c.get('user')!
  const db = c.var.db
  const [owned, joined, projects, passkeys] = await Promise.all([
    listOwnedSessions(db, user.id, 6),
    listJoinedSessions(db, user.id, 6),
    user.isGuest ? Promise.resolve([] as ProjectSummary[]) : listProjectsForUser(db, user.id, 6),
    user.isGuest ? Promise.resolve(null) : listPasskeys(db, user.id),
  ])

  return render(
    c,
    { title: 'マイページ', head: passkeys ? <PasskeyScript /> : undefined },
    <div class="container stack-lg">
      <PageHead
        title={`こんにちは、${user.nickname}さん`}
        subtitle={user.isGuest ? 'ゲストとして利用中です' : user.email}
        actions={
          <a href="/sessions/new" class="btn btn-primary">
            ＋ 新しいセッション
          </a>
        }
      />

      {user.isGuest && (
        <div class="callout">
          <div>
            <strong>アカウント登録でもっと便利に</strong>
            <p class="muted">プロジェクトでセッションを整理したり、チームで共有できます。今のデータはそのまま引き継がれます。</p>
          </div>
          <a href="/register" class="btn btn-primary btn-sm">
            無料で登録
          </a>
        </div>
      )}

      {!user.isGuest && (
        <section class="stack">
          <div class="section-head">
            <h2>プロジェクト</h2>
            <div class="button-row">
              <a href="/projects" class="btn btn-ghost btn-sm">
                すべて見る
              </a>
              <a href="/projects/new" class="btn btn-secondary btn-sm">
                ＋ 新規作成
              </a>
            </div>
          </div>
          {projects.length > 0 ? (
            <ProjectGrid projects={projects} />
          ) : (
            <EmptyState title="まだプロジェクトがありません">
              <a href="/projects/new" class="btn btn-secondary btn-sm">
                プロジェクトを作成
              </a>
            </EmptyState>
          )}
        </section>
      )}

      <div class="two-col">
        <section class="card stack">
          <div class="section-head">
            <h2>作成したセッション</h2>
            <a href="/sessions" class="btn btn-ghost btn-sm">
              すべて見る
            </a>
          </div>
          {owned.length > 0 ? (
            <SessionList sessions={owned} deletableBy={user.id} redirectTo="/mypage" />
          ) : (
            <EmptyState title="まだセッションがありません">
              <a href="/sessions/new" class="btn btn-secondary btn-sm">
                セッションを作成
              </a>
            </EmptyState>
          )}
        </section>

        <section class="card stack">
          <div class="section-head">
            <h2>参加したセッション</h2>
          </div>
          {joined.length > 0 ? (
            <SessionList sessions={joined} />
          ) : (
            <p class="muted small">共有URLから参加したセッションがここに表示されます。</p>
          )}
        </section>
      </div>

      <section class="card stack narrow">
        <h2>プロフィール</h2>
        <form method="post" action="/mypage/nickname" class="input-row">
          <label for="nickname" class="sr-only">
            ニックネーム
          </label>
          <input id="nickname" name="nickname" class="input" value={user.nickname} required maxlength={LIMITS.nickname} />
          <button type="submit" class="btn btn-secondary">
            ニックネームを変更
          </button>
        </form>
      </section>

      {passkeys && <PasskeySection passkeys={passkeys} />}
    </div>,
  )
})

homeRoutes.post('/mypage/nickname', requireUser, async (c) => {
  const form = await c.req.parseBody()
  const nickname = validateNickname(form.nickname)
  if (!nickname.ok) {
    setFlash(c, 'error', nickname.error)
  } else {
    await updateNickname(c.var.db, c.get('user')!.id, nickname.value)
    setFlash(c, 'success', 'ニックネームを変更しました')
  }
  return c.redirect('/mypage')
})
