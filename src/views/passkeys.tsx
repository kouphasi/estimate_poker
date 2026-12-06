import type { FC } from 'hono/jsx'
import type { Passkey } from '../db/schema'
import { LIMITS } from '../lib/validation'
import { Alert, formatDate } from './components'

/** パスキー用スクリプト。data-passkey の付いた要素は対応ブラウザでのみ表示される */
export const PasskeyScript: FC = () => <script type="module" src="/static/passkey.js"></script>

/** クライアントのエラー表示先 */
export const PasskeyError: FC = () => <div class="alert alert-error" role="alert" data-passkey-error hidden></div>

const PasskeyIcon: FC = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <circle cx="9" cy="8" r="4" />
    <path d="M2 21v-1a6 6 0 0 1 9.5-4.9" />
    <circle cx="18" cy="13" r="2.5" />
    <path d="M18 15.5V21l1.5-1.5L18 18" />
  </svg>
)

/** パスキー非対応ブラウザでのみ表示される案内 */
export const PasskeyUnsupported: FC = () => (
  <div data-passkey-unsupported hidden>
    <Alert>このブラウザはパスキーに対応していません。パスキー対応のブラウザ・端末でアクセスしてください。</Alert>
  </div>
)

/** ログイン画面の「パスキーでログイン」ボタン */
export const PasskeyLoginButton: FC<{ callbackUrl?: string }> = ({ callbackUrl }) => (
  <div class="stack" data-passkey hidden>
    <PasskeyError />
    <button type="button" class="btn btn-primary btn-block" data-passkey-login data-callback-url={callbackUrl ?? ''}>
      <PasskeyIcon />
      パスキーでログイン
    </button>
  </div>
)

/** 新規登録画面の「パスキーで登録」ボタン。同じ画面のニックネーム欄の値を使う */
export const PasskeySignupButton: FC<{ callbackUrl?: string }> = ({ callbackUrl }) => (
  <div class="stack" data-passkey hidden>
    <PasskeyError />
    <button type="button" class="btn btn-primary btn-block" data-passkey-signup data-callback-url={callbackUrl ?? ''}>
      <PasskeyIcon />
      パスキーで登録
    </button>
    <p class="help">指紋・顔認証・端末のPINでログインできるようになります。</p>
  </div>
)

/** マイページのパスキー管理 */
export const PasskeySection: FC<{ passkeys: Passkey[] }> = ({ passkeys }) => (
  <section class="card stack narrow">
    <div class="section-head">
      <h2>パスキー</h2>
    </div>
    <p class="muted small">
      指紋・顔認証・端末のPINでログインできます。パスキーはこの端末やパスワードマネージャーに保存されます。
    </p>
    {passkeys.length > 0 ? (
      <ul class="list">
        {passkeys.map((p) => (
          <li class="list-item">
            <div class="list-main">
              <span class="list-title">{p.name}</span>
              <span class="list-meta">
                <span>登録 {formatDate(p.createdAt)}</span>
                <span>{p.lastUsedAt ? `最終使用 ${formatDate(p.lastUsedAt)}` : '未使用'}</span>
                {p.backedUp && <span>同期済み</span>}
              </span>
            </div>
            <div class="list-side">
              <form
                method="post"
                action={`/mypage/passkeys/${encodeURIComponent(p.id)}/delete`}
                class="inline"
                data-confirm={`パスキー「${p.name}」を削除しますか？端末側のパスキーは別途削除してください。`}
              >
                <button type="submit" class="btn btn-ghost btn-sm btn-danger-text" aria-label={`パスキー「${p.name}」を削除`}>
                  削除
                </button>
              </form>
            </div>
          </li>
        ))}
      </ul>
    ) : (
      <p class="muted small">登録されたパスキーはありません。</p>
    )}
    <p class="muted small" data-passkey-unsupported hidden>
      このブラウザはパスキーに対応していません。
    </p>
    <div class="stack" data-passkey hidden>
      <PasskeyError />
      <form class="input-row" data-passkey-register>
        <label for="passkey-name" class="sr-only">
          パスキーの名前
        </label>
        <input id="passkey-name" name="name" class="input" maxlength={LIMITS.passkeyName} placeholder="名前（例: MacBook）" />
        <button type="submit" class="btn btn-secondary">
          パスキーを追加
        </button>
      </form>
    </div>
  </section>
)
