export const LIMITS = {
  nickname: 50,
  projectName: 100,
  projectDescription: 500,
  sessionName: 100,
  passkeyName: 50,
  passwordMin: 8,
  passwordMax: 128,
} as const

export type Result<T> = { ok: true; value: T } | { ok: false; error: string }

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

export function validateNickname(value: unknown): Result<string> {
  const v = str(value)
  if (!v) return { ok: false, error: 'ニックネームを入力してください' }
  if (v.length > LIMITS.nickname) return { ok: false, error: `ニックネームは${LIMITS.nickname}文字以内で入力してください` }
  return { ok: true, value: v }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function validateEmail(value: unknown): Result<string> {
  const v = str(value).toLowerCase()
  if (!v) return { ok: false, error: 'メールアドレスを入力してください' }
  if (v.length > 254 || !EMAIL_RE.test(v)) return { ok: false, error: 'メールアドレスの形式が正しくありません' }
  return { ok: true, value: v }
}

export function validatePassword(value: unknown): Result<string> {
  const v = typeof value === 'string' ? value : ''
  if (v.length < LIMITS.passwordMin) return { ok: false, error: `パスワードは${LIMITS.passwordMin}文字以上で入力してください` }
  if (v.length > LIMITS.passwordMax) return { ok: false, error: `パスワードは${LIMITS.passwordMax}文字以内で入力してください` }
  return { ok: true, value: v }
}

export function validateProjectInput(
  name: unknown,
  description: unknown,
): Result<{ name: string; description: string | null }> {
  const n = str(name)
  const d = str(description)
  if (!n) return { ok: false, error: 'プロジェクト名を入力してください' }
  if (n.length > LIMITS.projectName) return { ok: false, error: `プロジェクト名は${LIMITS.projectName}文字以内で入力してください` }
  if (d.length > LIMITS.projectDescription) return { ok: false, error: `説明は${LIMITS.projectDescription}文字以内で入力してください` }
  return { ok: true, value: { name: n, description: d || null } }
}

export function validateSessionName(value: unknown): Result<string | null> {
  const v = str(value)
  if (v.length > LIMITS.sessionName) return { ok: false, error: `セッション名は${LIMITS.sessionName}文字以内で入力してください` }
  return { ok: true, value: v || null }
}

/** パスキーの表示名（空なら fallback） */
export function validatePasskeyName(value: unknown, fallback: string): Result<string> {
  const v = str(value)
  if (v.length > LIMITS.passkeyName) return { ok: false, error: `パスキー名は${LIMITS.passkeyName}文字以内で入力してください` }
  return { ok: true, value: v || fallback }
}

/** オープンリダイレクト防止: 同一オリジンの相対パスのみ許可 */
export function safeRedirectPath(value: unknown, fallback = '/mypage'): string {
  if (typeof value !== 'string') return fallback
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return fallback
  return value
}
