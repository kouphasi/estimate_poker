import { describe, expect, it } from 'vitest'
import { account, Client, guest, ORIGIN } from './helpers'
import { SoftAuthenticator } from './webauthn'

type OptionsRes = { challengeId: string; options: { challenge: string; rp?: { id?: string }; rpId?: string; user?: { id: string } } }

async function registerPasskey(client: Client, name = 'テスト端末'): Promise<SoftAuthenticator> {
  const authenticator = await SoftAuthenticator.create()
  const { challengeId, options } = (await (await client.json('/auth/passkey/register/options')).json()) as OptionsRes
  const res = await client.json('/auth/passkey/register/verify', { challengeId, name, response: await authenticator.register(options, ORIGIN) })
  expect(res.status).toBe(200)
  return authenticator
}

async function loginOptions(client: Client): Promise<OptionsRes> {
  const res = await client.json('/auth/passkey/login/options')
  expect(res.status).toBe(200)
  return (await res.json()) as OptionsRes
}

describe('パスキー', () => {
  it('登録 → ログアウト → パスキーでログイン', async () => {
    const { client } = await account('パスキー太郎')
    const authenticator = await registerPasskey(client, 'MacBook')
    const mypage = await client.html('/mypage')
    expect(mypage).toContain('MacBook')
    expect(mypage).toContain('未使用')

    await client.post('/logout')
    const { challengeId, options } = await loginOptions(client)
    expect(options.rpId).toBe('localhost')
    const res = await client.json('/auth/passkey/login/verify', {
      challengeId,
      callbackUrl: '/projects',
      response: await authenticator.authenticate(options, ORIGIN),
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ redirectTo: '/projects' })
    const html = await client.html('/mypage')
    expect(html).toContain('パスキー太郎')
    expect(html).toContain('最終使用')
  })

  it('チャレンジは使い捨て', async () => {
    const { client } = await account('a')
    const authenticator = await registerPasskey(client)
    const login = new Client()
    const { challengeId, options } = await loginOptions(login)
    const response = await authenticator.authenticate(options, ORIGIN)
    expect((await login.json('/auth/passkey/login/verify', { challengeId, response })).status).toBe(200)
    const again = await new Client().json('/auth/passkey/login/verify', { challengeId, response })
    expect(again.status).toBe(400)
  })

  it('別オリジンでの署名・未登録のパスキー・不正な遷移先', async () => {
    const { client } = await account('b')
    const authenticator = await registerPasskey(client)

    const other = new Client()
    let { challengeId, options } = await loginOptions(other)
    let res = await other.json('/auth/passkey/login/verify', { challengeId, response: await authenticator.authenticate(options, 'https://evil.example') })
    expect(res.status).toBe(401)

    ;({ challengeId, options } = await loginOptions(other))
    const unknown = await SoftAuthenticator.create()
    await unknown.register({ challenge: 'x' }, ORIGIN)
    res = await other.json('/auth/passkey/login/verify', { challengeId, response: await unknown.authenticate(options, ORIGIN) })
    expect(res.status).toBe(401)
    expect(other.cookies.has('ep_session')).toBe(false)

    ;({ challengeId, options } = await loginOptions(other))
    res = await other.json('/auth/passkey/login/verify', {
      challengeId,
      callbackUrl: '//evil.example',
      response: await authenticator.authenticate(options, ORIGIN),
    })
    expect(await res.json()).toEqual({ redirectTo: '/mypage' })
  })

  it('ゲストは登録できない・ゲストがパスキーでログインするとデータを統合する', async () => {
    const g = await guest('ゲスト')
    expect((await g.json('/auth/passkey/register/options')).status).toBe(401)
    expect(await g.html('/mypage')).not.toContain('パスキーを追加')

    const { client } = await account('本人')
    const authenticator = await registerPasskey(client)
    const res = await g.post('/sessions/new', { name: 'パスキー統合' })
    expect(res.status).toBe(302)
    const { challengeId, options } = await loginOptions(g)
    await g.json('/auth/passkey/login/verify', { challengeId, response: await authenticator.authenticate(options, ORIGIN) })
    const html = await g.html('/mypage')
    expect(html).toContain('本人')
    expect(html).toContain('パスキー統合')
  })

  it('他人の登録チャレンジは使えない・同じパスキーは二重登録できない', async () => {
    const { client: alice } = await account('alice')
    const { client: bob } = await account('bob')
    const authenticator = await SoftAuthenticator.create()
    const { challengeId, options } = (await (await alice.json('/auth/passkey/register/options')).json()) as OptionsRes
    const stolen = await bob.json('/auth/passkey/register/verify', { challengeId, response: await authenticator.register(options, ORIGIN) })
    expect(stolen.status).toBe(400)

    const registered = await registerPasskey(alice)
    const again = (await (await alice.json('/auth/passkey/register/options')).json()) as OptionsRes
    const dup = await alice.json('/auth/passkey/register/verify', {
      challengeId: again.challengeId,
      response: await registered.register(again.options, ORIGIN),
    })
    expect(dup.status).toBe(400)
  })

  it('削除は本人のみ', async () => {
    const { client: owner } = await account('owner')
    const authenticator = await registerPasskey(owner, '消す端末')
    const { client: other } = await account('other')
    const path = `/mypage/passkeys/${authenticator.id}/delete`
    expect((await other.post(path)).status).toBe(404)
    expect(await owner.html('/mypage')).toContain('消す端末')
    expect((await owner.post(path)).status).toBe(302)
    expect(await owner.html('/mypage')).not.toContain('消す端末')
  })

  it('ログイン画面にパスキーのボタンを表示する', async () => {
    const html = await new Client().html('/login?callbackUrl=%2Fprojects')
    expect(html).toContain('data-passkey-login')
    expect(html).toContain('data-callback-url="/projects"')
    expect(html).toContain('autocomplete="email webauthn"')
    expect(html).toContain('/static/passkey.js')
  })
})
