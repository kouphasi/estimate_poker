// パスキー（WebAuthn）のログイン・登録。ログイン画面とマイページで読み込む
import {
  browserSupportsWebAuthn,
  browserSupportsWebAuthnAutofill,
  startAuthentication,
  startRegistration,
  WebAuthnError,
} from '@simplewebauthn/browser'

type Json = Record<string, unknown>

async function postJson<T>(path: string, body: Json = {}): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    credentials: 'same-origin',
  })
  const data = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) throw new Error(data.error ?? '通信に失敗しました')
  return data
}

/** ユーザーが操作をやめた・別の操作で中断された場合は true（エラー表示しない） */
function isCancelled(err: unknown): boolean {
  if (!(err instanceof Error)) return false
  if (err instanceof WebAuthnError && err.code === 'ERROR_CEREMONY_ABORTED') return true
  // NotAllowedError: ダイアログを閉じた・タイムアウト
  return err.name === 'AbortError' || err.name === 'NotAllowedError'
}

function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof WebAuthnError && err.code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED') {
    return 'この端末のパスキーは既に登録されています'
  }
  if (err instanceof Error && !(err instanceof WebAuthnError) && err.message) return err.message
  return fallback
}

function showError(scope: Element | null, message: string | null) {
  const el = scope?.querySelector<HTMLElement>('[data-passkey-error]')
  if (!el) return
  el.textContent = message ?? ''
  el.hidden = !message
}

// ---------------------------------------------------------------- ログイン

async function login(button: HTMLButtonElement | null, autofill: boolean): Promise<void> {
  const scope = button?.closest('[data-passkey]') ?? null
  const callbackUrl = button?.dataset.callbackUrl || new URLSearchParams(location.search).get('callbackUrl') || undefined
  const { challengeId, options } = await postJson<{ challengeId: string; options: Parameters<typeof startAuthentication>[0]['optionsJSON'] }>(
    '/auth/passkey/login/options',
  )
  // startAuthentication は進行中の別の呼び出し（オートフィル待ち）を中断してから始まる
  const response = await startAuthentication({ optionsJSON: options, useBrowserAutofill: autofill })
  if (button) button.disabled = true
  try {
    const { redirectTo } = await postJson<{ redirectTo: string }>('/auth/passkey/login/verify', { challengeId, response, callbackUrl })
    location.href = redirectTo
  } catch (err) {
    showError(scope, errorMessage(err, 'パスキーでログインできませんでした'))
    if (button) button.disabled = false
  }
}

/** フォームのオートフィル候補にパスキーを出す（conditional UI） */
async function startAutofill(button: HTMLButtonElement | null) {
  if (!document.querySelector('input[autocomplete~="webauthn"]')) return
  if (!(await browserSupportsWebAuthnAutofill())) return
  try {
    await login(button, true)
  } catch (err) {
    // ボタン操作で中断された場合など。オートフィルの失敗は表示しない
    if (!isCancelled(err)) console.warn('passkey autofill failed', err)
  }
}

function setupLogin() {
  const button = document.querySelector<HTMLButtonElement>('[data-passkey-login]')
  button?.addEventListener('click', async () => {
    const scope = button.closest('[data-passkey]')
    showError(scope, null)
    try {
      await login(button, false)
    } catch (err) {
      if (!isCancelled(err)) showError(scope, errorMessage(err, 'パスキーでログインできませんでした'))
      // ボタンの操作で止めたオートフィルを再開
      void startAutofill(button)
    }
  })
  void startAutofill(button)
}

// ---------------------------------------------------------------- 登録

function setupRegister() {
  const form = document.querySelector<HTMLFormElement>('[data-passkey-register]')
  if (!form) return
  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    const scope = form.closest('[data-passkey]')
    const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')
    showError(scope, null)
    if (submit) submit.disabled = true
    try {
      const { challengeId, options } = await postJson<{
        challengeId: string
        options: Parameters<typeof startRegistration>[0]['optionsJSON']
      }>('/auth/passkey/register/options')
      const response = await startRegistration({ optionsJSON: options })
      const name = new FormData(form).get('name')
      await postJson('/auth/passkey/register/verify', { challengeId, response, name: typeof name === 'string' ? name : '' })
      location.reload()
    } catch (err) {
      if (!isCancelled(err)) showError(scope, errorMessage(err, 'パスキーを登録できませんでした'))
      if (submit) submit.disabled = false
    }
  })
}

// ---------------------------------------------------------------- 新規登録（パスキーだけでアカウント作成）

function setupSignup() {
  const button = document.querySelector<HTMLButtonElement>('[data-passkey-signup]')
  if (!button) return
  button.addEventListener('click', async () => {
    const scope = button.closest('[data-passkey]')
    const nickname = document.querySelector<HTMLInputElement>('#nickname')
    const email = document.querySelector<HTMLInputElement>('#email')
    // ニックネーム・メールアドレスは任意。入力されたメールアドレスの形式だけ確認する
    if (email?.validity.typeMismatch && !email.reportValidity()) return
    showError(scope, null)
    button.disabled = true
    try {
      const { challengeId, options } = await postJson<{
        challengeId: string
        options: Parameters<typeof startRegistration>[0]['optionsJSON']
      }>('/auth/passkey/signup/options', { nickname: nickname?.value ?? '', email: email?.value ?? '' })
      const response = await startRegistration({ optionsJSON: options })
      const { redirectTo } = await postJson<{ redirectTo: string }>('/auth/passkey/signup/verify', {
        challengeId,
        response,
        callbackUrl: button.dataset.callbackUrl || undefined,
      })
      location.href = redirectTo
    } catch (err) {
      if (!isCancelled(err)) showError(scope, errorMessage(err, 'パスキーで登録できませんでした'))
      button.disabled = false
    }
  })
}

// ---------------------------------------------------------------- 初期化

if (browserSupportsWebAuthn()) {
  document.querySelectorAll<HTMLElement>('[data-passkey]').forEach((el) => (el.hidden = false))
  setupLogin()
  setupRegister()
  setupSignup()
} else {
  document.querySelectorAll<HTMLElement>('[data-passkey-unsupported]').forEach((el) => (el.hidden = false))
}
