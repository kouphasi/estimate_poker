import { env } from 'cloudflare:workers'
import { app } from '../src/index'
import { SoftAuthenticator } from './webauthn'

export const ORIGIN = 'http://localhost'

/** Cookie を保持する簡易ブラウザ */
export class Client {
  cookies = new Map<string, string>()

  private cookieHeader(): string {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ')
  }

  private store(res: Response) {
    for (const line of res.headers.getSetCookie()) {
      const [pair, ...attrs] = line.split(';')
      const idx = pair.indexOf('=')
      const name = pair.slice(0, idx).trim()
      const value = pair.slice(idx + 1).trim()
      const expired = attrs.some((a) => /max-age=0/i.test(a.trim()))
      if (expired || value === '') this.cookies.delete(name)
      else this.cookies.set(name, value)
    }
  }

  async request(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers)
    if (this.cookies.size) headers.set('Cookie', this.cookieHeader())
    const res = await app.request(`${ORIGIN}${path}`, { ...init, headers, redirect: 'manual' }, env)
    this.store(res)
    return res
  }

  get(path: string) {
    return this.request(path)
  }

  /** フォーム送信（同一オリジン） */
  post(path: string, form: Record<string, string> = {}, origin = ORIGIN) {
    return this.request(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: origin },
      body: new URLSearchParams(form).toString(),
    })
  }

  api(path: string, method = 'GET', body?: unknown) {
    return this.request(`/api${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  }

  /** JSON POST（/api 以外のエンドポイント用） */
  json(path: string, body: unknown = {}) {
    return this.request(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify(body),
    })
  }

  async html(path: string): Promise<string> {
    return (await this.get(path)).text()
  }
}

export type OptionsRes = {
  challengeId: string
  options: { challenge: string; rp?: { id?: string }; rpId?: string; user?: { id: string; name: string } }
}

/** パスキーで新規登録する（ログイン中のゲストならそのまま昇格） */
export async function signupWithPasskey(client: Client, nickname: string, callbackUrl?: string) {
  const authenticator = await SoftAuthenticator.create()
  const optionsRes = await client.json('/auth/passkey/signup/options', { nickname })
  if (optionsRes.status !== 200) throw new Error(`signup options failed: ${optionsRes.status}`)
  const { challengeId, options } = (await optionsRes.json()) as OptionsRes
  const res = await client.json('/auth/passkey/signup/verify', { challengeId, callbackUrl, response: await authenticator.register(options, ORIGIN) })
  return { authenticator, res }
}

export async function loginOptions(client: Client): Promise<OptionsRes> {
  const res = await client.json('/auth/passkey/login/options')
  if (res.status !== 200) throw new Error(`login options failed: ${res.status}`)
  return (await res.json()) as OptionsRes
}

/** パスキーでログインする */
export async function loginWithPasskey(client: Client, authenticator: SoftAuthenticator, callbackUrl?: string, origin = ORIGIN) {
  const { challengeId, options } = await loginOptions(client)
  return client.json('/auth/passkey/login/verify', { challengeId, callbackUrl, response: await authenticator.authenticate(options, origin) })
}

/**
 * 招待URL（セッションの共有URL）からゲストとして参加したクライアントを返す。
 * shareToken を省略すると、別アカウントが作成したセッションに参加する。
 */
export async function guest(nickname: string, shareToken?: string): Promise<Client> {
  const token = shareToken ?? (await createSession((await account('招待者')).client))
  const client = new Client()
  const res = await client.post(`/estimate/${token}/join`, { nickname })
  if (res.status !== 302 || !client.cookies.has('ep_session')) throw new Error(`guest join failed: ${res.status}`)
  return client
}

/** パスキーで登録したアカウントのクライアントを返す */
export async function account(nickname: string): Promise<{ client: Client; authenticator: SoftAuthenticator }> {
  const client = new Client()
  const { authenticator, res } = await signupWithPasskey(client, nickname)
  if (res.status !== 200) throw new Error(`signup failed: ${res.status}`)
  return { client, authenticator }
}

/** セッションを作成して shareToken を返す */
export async function createSession(client: Client, form: Record<string, string> = {}): Promise<string> {
  const res = await client.post('/sessions/new', form)
  const location = res.headers.get('Location') ?? ''
  const match = location.match(/^\/estimate\/([\w-]+)$/)
  if (!match) throw new Error(`unexpected redirect: ${res.status} ${location}`)
  return match[1]
}
