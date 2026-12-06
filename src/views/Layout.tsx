import type { Child, FC } from 'hono/jsx'
import type { CurrentUser, Flash } from '../env'

type LayoutProps = {
  title?: string
  user: CurrentUser | null
  flash: Flash | null
  /** <head> に追加する要素（OGPなど） */
  head?: Child
  /** ページ固有のクラス（背景の切り替えなど） */
  bodyClass?: string
  children?: Child
}

const APP_NAME = 'Estimate Poker'

export const Logo: FC = () => (
  <svg class="logo-mark" viewBox="0 0 32 32" aria-hidden="true">
    <rect x="4" y="6" width="16" height="22" rx="3" transform="rotate(-12 12 17)" fill="var(--accent-2)" />
    <rect x="11" y="4" width="16" height="22" rx="3" fill="var(--accent)" />
    <path d="M19 10.5c-1.6-1.9-4.8-.6-4.2 1.8.4 1.6 2.6 3 4.2 4.5 1.6-1.5 3.8-2.9 4.2-4.5.6-2.4-2.6-3.7-4.2-1.8z" fill="#fff" />
  </svg>
)

export const Layout: FC<LayoutProps> = ({ title, user, flash, head, bodyClass, children }) => {
  const fullTitle = title ? `${title} | ${APP_NAME}` : APP_NAME
  return (
    <html lang="ja">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{fullTitle}</title>
        <meta name="description" content="チームで工数を見積もるプランニングポーカー" />
        <meta name="theme-color" content="#4f46e5" />
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="stylesheet" href="/static/app.css" />
        {head}
        <script src="/static/app.js" defer></script>
      </head>
      <body class={bodyClass}>
        <header class="app-header">
          <div class="container header-inner">
            <a href={user ? '/mypage' : '/'} class="brand">
              <Logo />
              <span>{APP_NAME}</span>
            </a>
            {user ? (
              <nav class="nav">
                <a href="/mypage">マイページ</a>
                <a href="/sessions">セッション</a>
                {!user.isGuest && <a href="/projects">プロジェクト</a>}
                <span class="user-chip" title={user.isGuest ? 'ゲストユーザー' : user.nickname}>
                  <span class="avatar">{user.nickname.slice(0, 1)}</span>
                  <span class="user-name">{user.nickname}</span>
                  {user.isGuest && <span class="badge badge-muted">ゲスト</span>}
                </span>
                <form method="post" action="/logout" class="inline">
                  <button type="submit" class="btn btn-ghost btn-sm">ログアウト</button>
                </form>
              </nav>
            ) : (
              <nav class="nav">
                <a href="/login">ログイン</a>
                <a href="/register" class="btn btn-primary btn-sm">新規登録</a>
              </nav>
            )}
          </div>
        </header>

        <main class="app-main">{children}</main>

        <footer class="app-footer">
          <div class="container">© {APP_NAME} — Planning poker for teams</div>
        </footer>

        <div id="toast-region" class="toast-region" aria-live="polite">
          {flash && (
            <div class={`toast toast-${flash.type}`} role="status">
              {flash.message}
            </div>
          )}
        </div>
      </body>
    </html>
  )
}
