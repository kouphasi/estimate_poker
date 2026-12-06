// パスキー（WebAuthn）での登録・ログイン。
// options → ブラウザで navigator.credentials → verify の2往復。チャレンジは D1 に保存して使い捨てにする。
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server'
import type { Context } from 'hono'
import { Hono } from 'hono'
import {
  consumeChallenge,
  createAccountWithPasskey,
  createChallenge,
  deletePasskey,
  findPasskeyById,
  hasNonPasskeyLogin,
  insertPasskey,
  listPasskeys,
  parseTransports,
  recordPasskeyUse,
  type PendingUser,
} from '../db/passkeys'
import { findUserByEmail, findUserById, mergeGuestInto } from '../db/users'
import type { AppEnv } from '../env'
import { base64urlDecode, base64urlEncode, newId } from '../lib/crypto'
import { appOrigin } from '../lib/render'
import { safeRedirectPath, validateEmail, validateNickname, validatePasskeyName } from '../lib/validation'
import { requireAccount, setFlash, signIn } from '../middleware/auth'

export const passkeyRoutes = new Hono<AppEnv>()

const RP_NAME = 'Estimate Poker'

/** Relying Party。APP_URL（未設定ならリクエストURL）のホスト名を RP ID にする */
function relyingParty(c: Context<AppEnv>): { rpID: string; origin: string } {
  const origin = appOrigin(c)
  return { rpID: new URL(origin).hostname, origin }
}

async function readJson(c: Context<AppEnv>): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await c.req.json()
    return body && typeof body === 'object' ? (body as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

function isCredentialJson(value: unknown): boolean {
  return Boolean(value && typeof value === 'object' && typeof (value as { id?: unknown }).id === 'string')
}

const isFilled = (value: unknown) => typeof value === 'string' && value.trim() !== ''

const fail = (c: Context<AppEnv>, error: string, status: 400 | 401 = 400) => c.json({ error }, status)

// ---------------------------------------------------------------- 登録（ログイン中のアカウントに追加）

passkeyRoutes.post('/auth/passkey/register/options', async (c) => {
  const user = c.get('user')
  if (!user || user.isGuest) return fail(c, 'パスキーを登録するにはアカウントでログインしてください', 401)
  const db = c.var.db
  const { rpID } = relyingParty(c)
  const existing = await listPasskeys(db, user.id)

  const options = await generateRegistrationOptions({
    rpName: RP_NAME,
    rpID,
    userID: new TextEncoder().encode(user.id),
    userName: user.email ?? user.nickname,
    userDisplayName: user.nickname,
    attestationType: 'none',
    excludeCredentials: existing.map((p) => ({ id: p.id, transports: parseTransports(p.transports) })),
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  })
  const challengeId = await createChallenge(db, { challenge: options.challenge, type: 'registration', userId: user.id })
  return c.json({ challengeId, options })
})

passkeyRoutes.post('/auth/passkey/register/verify', async (c) => {
  const user = c.get('user')
  if (!user || user.isGuest) return fail(c, 'パスキーを登録するにはアカウントでログインしてください', 401)
  const body = await readJson(c)
  const name = validatePasskeyName(body.name, DEFAULT_PASSKEY_NAME)
  if (!name.ok) return fail(c, name.error)
  if (typeof body.challengeId !== 'string' || !isCredentialJson(body.response)) return fail(c, 'リクエストが不正です')

  const db = c.var.db
  const saved = await consumeChallenge(db, body.challengeId, 'registration')
  if (!saved || saved.userId !== user.id) return fail(c, '有効期限が切れました。もう一度お試しください')

  const { rpID, origin } = relyingParty(c)
  let verification: Awaited<ReturnType<typeof verifyRegistrationResponse>>
  try {
    verification = await verifyRegistrationResponse({
      response: body.response as RegistrationResponseJSON,
      expectedChallenge: saved.challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
    })
  } catch (err) {
    console.warn('passkey registration verification failed', err)
    return fail(c, 'パスキーを確認できませんでした')
  }
  if (!verification.verified) return fail(c, 'パスキーを確認できませんでした')

  const { credential, credentialBackedUp } = verification.registrationInfo
  if (await findPasskeyById(db, credential.id)) return fail(c, 'このパスキーは既に登録されています')
  await insertPasskey(db, {
    id: credential.id,
    userId: user.id,
    publicKey: base64urlEncode(credential.publicKey),
    counter: credential.counter,
    transports: credential.transports,
    name: name.value,
    backedUp: credentialBackedUp,
  })
  setFlash(c, 'success', 'パスキーを登録しました')
  return c.json({ ok: true })
})

// ---------------------------------------------------------------- 新規登録（パスキーだけでアカウントを作成）

const DEFAULT_PASSKEY_NAME = 'パスキー'

passkeyRoutes.post('/auth/passkey/signup/options', async (c) => {
  const current = c.get('user')
  if (current && !current.isGuest) return fail(c, '既にログインしています')
  const body = await readJson(c)
  // ニックネーム・メールアドレスはどちらも任意。ニックネームが空なら登録後に設定画面へ進む
  let nickname = current?.nickname ?? ''
  if (isFilled(body.nickname)) {
    const v = validateNickname(body.nickname)
    if (!v.ok) return fail(c, v.error)
    nickname = v.value
  }
  let email: string | null = null
  if (isFilled(body.email)) {
    const v = validateEmail(body.email)
    if (!v.ok) return fail(c, v.error)
    email = v.value
  }
  const db = c.var.db
  if (email && (await findUserByEmail(db, email))) return fail(c, 'このメールアドレスは既に登録されています')

  // ゲストはそのままアカウントに昇格させる（作成済みのセッションを引き継ぐ）
  const pendingUser: PendingUser = current
    ? { id: current.id, email, nickname, guestId: current.id }
    : { id: newId(), email, nickname }
  const { rpID } = relyingParty(c)
  // userName はパスワードマネージャーでの表示名になる
  const userName = email ?? (nickname || `${RP_NAME} ユーザー`)
  const options = await generateRegistrationOptions({
    rpName: RP_NAME,
    rpID,
    userID: new TextEncoder().encode(pendingUser.id),
    userName,
    userDisplayName: nickname || userName,
    attestationType: 'none',
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  })
  const challengeId = await createChallenge(db, { challenge: options.challenge, type: 'registration', pendingUser })
  return c.json({ challengeId, options })
})

passkeyRoutes.post('/auth/passkey/signup/verify', async (c) => {
  const body = await readJson(c)
  if (typeof body.challengeId !== 'string' || !isCredentialJson(body.response)) return fail(c, 'リクエストが不正です')
  const db = c.var.db
  const saved = await consumeChallenge(db, body.challengeId, 'registration')
  const pending = saved?.pendingUser
  if (!saved || !pending) return fail(c, '有効期限が切れました。もう一度お試しください')
  // ゲストの昇格は、チャレンジを発行したゲスト本人のみ
  const current = c.get('user')
  if (current && !current.isGuest) return fail(c, '既にログインしています')
  if (pending.guestId && pending.guestId !== current?.id) return fail(c, '有効期限が切れました。もう一度お試しください')

  const { rpID, origin } = relyingParty(c)
  let verification: Awaited<ReturnType<typeof verifyRegistrationResponse>>
  try {
    verification = await verifyRegistrationResponse({
      response: body.response as RegistrationResponseJSON,
      expectedChallenge: saved.challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
    })
  } catch (err) {
    console.warn('passkey signup verification failed', err)
    return fail(c, 'パスキーを確認できませんでした')
  }
  if (!verification.verified) return fail(c, 'パスキーを確認できませんでした')

  const { credential, credentialBackedUp } = verification.registrationInfo
  if (await findPasskeyById(db, credential.id)) return fail(c, 'このパスキーは既に登録されています')
  if (pending.email && (await findUserByEmail(db, pending.email))) return fail(c, 'このメールアドレスは既に登録されています')
  try {
    await createAccountWithPasskey(db, pending, {
      id: credential.id,
      publicKey: base64urlEncode(credential.publicKey),
      counter: credential.counter,
      transports: credential.transports,
      name: DEFAULT_PASSKEY_NAME,
      backedUp: credentialBackedUp,
    })
  } catch (err) {
    // 同時登録でメールアドレスの一意制約に当たった場合など
    console.warn('passkey signup failed', err)
    return fail(c, 'アカウントを作成できませんでした。もう一度お試しください')
  }
  await signIn(c, pending.id)
  const redirectTo = safeRedirectPath(body.callbackUrl)
  if (!pending.nickname) return c.json({ redirectTo: `/setup-nickname?callbackUrl=${encodeURIComponent(redirectTo)}` })
  setFlash(c, 'success', 'アカウントを登録しました')
  return c.json({ redirectTo })
})

// ---------------------------------------------------------------- ログイン

passkeyRoutes.post('/auth/passkey/login/options', async (c) => {
  const { rpID } = relyingParty(c)
  // allowCredentials を空にして、端末に保存されたパスキーから選んでもらう（ユーザー名入力なし）
  const options = await generateAuthenticationOptions({ rpID, userVerification: 'required' })
  const challengeId = await createChallenge(c.var.db, { challenge: options.challenge, type: 'authentication' })
  return c.json({ challengeId, options })
})

passkeyRoutes.post('/auth/passkey/login/verify', async (c) => {
  const body = await readJson(c)
  if (typeof body.challengeId !== 'string' || !isCredentialJson(body.response)) return fail(c, 'リクエストが不正です')
  const response = body.response as AuthenticationResponseJSON

  const db = c.var.db
  const saved = await consumeChallenge(db, body.challengeId, 'authentication')
  if (!saved) return fail(c, '有効期限が切れました。もう一度お試しください')

  const passkey = await findPasskeyById(db, response.id)
  if (!passkey) return fail(c, 'このパスキーは登録されていません', 401)

  const { rpID, origin } = relyingParty(c)
  let verification: Awaited<ReturnType<typeof verifyAuthenticationResponse>>
  try {
    verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge: saved.challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      credential: {
        id: passkey.id,
        publicKey: base64urlDecode(passkey.publicKey),
        counter: passkey.counter,
        transports: parseTransports(passkey.transports),
      },
      requireUserVerification: true,
    })
  } catch (err) {
    console.warn('passkey authentication verification failed', err)
    return fail(c, 'パスキーでログインできませんでした', 401)
  }
  if (!verification.verified) return fail(c, 'パスキーでログインできませんでした', 401)

  const { newCounter, credentialBackedUp } = verification.authenticationInfo
  await recordPasskeyUse(db, passkey.id, { counter: newCounter, backedUp: credentialBackedUp })

  const user = await findUserById(db, passkey.userId)
  if (!user) return fail(c, 'パスキーでログインできませんでした', 401)
  const current = c.get('user')
  if (current?.isGuest) await mergeGuestInto(db, current.id, user.id)
  await signIn(c, user.id)
  setFlash(c, 'success', `おかえりなさい、${user.nickname}さん`)
  return c.json({ redirectTo: safeRedirectPath(body.callbackUrl) })
})

// ---------------------------------------------------------------- 削除

passkeyRoutes.post('/mypage/passkeys/:id/delete', requireAccount, async (c) => {
  const db = c.var.db
  const userId = c.get('user')!.id
  const id = c.req.param('id')
  const passkeys = await listPasskeys(db, userId)
  if (!passkeys.some((p) => p.id === id)) return c.notFound()
  // パスキーしかログイン手段がないユーザーが最後の1つを消すとログインできなくなる
  if (passkeys.length === 1 && !(await hasNonPasskeyLogin(db, userId))) {
    setFlash(c, 'error', '最後のログイン手段のため削除できません')
    return c.redirect('/mypage')
  }
  await deletePasskey(db, userId, id)
  setFlash(c, 'success', 'パスキーを削除しました')
  return c.redirect('/mypage')
})
