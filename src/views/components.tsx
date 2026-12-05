import type { Child, FC } from 'hono/jsx'
import type { SessionSummary } from '../db/sessions'
import { formatDays } from '../lib/estimate'

const dateFormatter = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
})

export function formatDate(epochMs: number): string {
  return dateFormatter.format(new Date(epochMs))
}

export const PageHead: FC<{ title: string; subtitle?: Child; actions?: Child; back?: { href: string; label: string } }> = ({
  title,
  subtitle,
  actions,
  back,
}) => (
  <div class="page-head">
    <div>
      {back && (
        <a href={back.href} class="back-link">
          ← {back.label}
        </a>
      )}
      <h1>{title}</h1>
      {subtitle && <p class="muted">{subtitle}</p>}
    </div>
    {actions && <div class="page-actions">{actions}</div>}
  </div>
)

export const Alert: FC<{ type?: 'error' | 'info' | 'success'; children?: Child }> = ({ type = 'error', children }) => (
  <div class={`alert alert-${type}`} role={type === 'error' ? 'alert' : 'status'}>
    {children}
  </div>
)

export const Field: FC<{ label: string; htmlFor: string; help?: string; children?: Child }> = ({ label, htmlFor, help, children }) => (
  <div class="field">
    <label for={htmlFor} class="label">
      {label}
    </label>
    {children}
    {help && <p class="help">{help}</p>}
  </div>
)

export const EmptyState: FC<{ title: string; children?: Child }> = ({ title, children }) => (
  <div class="empty">
    <div class="empty-cards" aria-hidden="true">
      <span />
      <span />
      <span />
    </div>
    <p class="empty-title">{title}</p>
    {children}
  </div>
)

export const SessionStatusBadge: FC<{ session: Pick<SessionSummary, 'status' | 'is_revealed' | 'final_estimate'> }> = ({
  session,
}) => {
  if (session.status === 'FINALIZED') {
    return (
      <span class="badge badge-success">
        確定 {session.final_estimate !== null ? formatDays(session.final_estimate) : ''}
      </span>
    )
  }
  if (session.is_revealed) return <span class="badge badge-accent">公開中</span>
  return <span class="badge badge-info">見積もり中</span>
}

/** セッション一覧 */
export const SessionList: FC<{
  sessions: SessionSummary[]
  /** 削除ボタンを表示するユーザーID（オーナーのみ削除可） */
  deletableBy?: string
  /** すべてのセッションを削除可能（プロジェクトオーナー） */
  deleteAll?: boolean
  showProject?: boolean
  redirectTo?: string
}> = ({ sessions, deletableBy, deleteAll = false, showProject = true, redirectTo }) => (
  <ul class="list">
    {sessions.map((s) => (
      <li class="list-item">
        <a href={`/estimate/${s.share_token}`} class="list-main">
          <span class="list-title">{s.name || '名称未設定のセッション'}</span>
          <span class="list-meta">
            {showProject && s.project_name && <span class="tag">{s.project_name}</span>}
            <span>{formatDate(s.created_at)}</span>
            <span>
              投票 {s.voted_count}/{s.participant_count}
            </span>
          </span>
        </a>
        <div class="list-side">
          <SessionStatusBadge session={s} />
          {(deleteAll || (deletableBy && s.owner_id === deletableBy)) && (
            <form
              method="post"
              action={`/sessions/${s.share_token}/delete`}
              class="inline"
              data-confirm={`「${s.name || '名称未設定のセッション'}」を削除しますか？この操作は取り消せません。`}
            >
              {redirectTo && <input type="hidden" name="redirectTo" value={redirectTo} />}
              <button type="submit" class="btn btn-ghost btn-sm btn-danger-text" aria-label="セッションを削除">
                削除
              </button>
            </form>
          )}
        </div>
      </li>
    ))}
  </ul>
)

/** フォームの hidden フィールドでログイン後の戻り先を引き回す */
export const CallbackField: FC<{ value?: string }> = ({ value }) =>
  value ? <input type="hidden" name="callbackUrl" value={value} /> : null
