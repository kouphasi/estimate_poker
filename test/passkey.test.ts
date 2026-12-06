import { describe, expect, it } from 'vitest'
import { account, Client, createSession, guest, ORIGIN, uniqueEmail } from './helpers'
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

async function signupWithPasskey(client: Client, nickname: string, email: string | undefined = uniqueEmail(), callbackUrl?: string) {
  const authenticator = await SoftAuthenticator.create()
  const optionsRes = await client.json('/auth/passkey/signup/options', { nickname, email })
  expect(optionsRes.status).toBe(200)
  const { challengeId, options } = (await optionsRes.json()) as OptionsRes
  const res = await client.json('/auth/passkey/signup/verify', { challengeId, callbackUrl, response: await authenticator.register(options, ORIGIN) })
  return { authenticator, email, res }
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

  it('新規登録画面にパスキー登録ボタンを表示する', async () => {
    const html = await new Client().html('/register')
    expect(html).toContain('data-passkey-signup')
    expect(html).toContain('/static/passkey.js')
  })
})

describe('パスキーでの新規登録', () => {
  it('パスキーだけでアカウントを作成 → ログアウト → パスキーでログイン', async () => {
    const client = new Client()
    const { authenticator, email, res } = await signupWithPasskey(client, 'パスキー花子', undefined, '/projects')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ redirectTo: '/projects' })
    const mypage = await client.html('/mypage')
    expect(mypage).toContain('パスキー花子')
    expect(mypage).toContain('パスキーを追加')
    expect((await client.get('/projects')).status).toBe(200)

    await client.post('/logout')
    // パスワードは設定されていない
    expect((await client.post('/login', { email, password: 'password123' })).status).toBe(401)
    const { challengeId, options } = await loginOptions(client)
    const login = await client.json('/auth/passkey/login/verify', { challengeId, response: await authenticator.authenticate(options, ORIGIN) })
    expect(login.status).toBe(200)

    // 唯一のログイン手段なので削除できない
    await client.post(`/mypage/passkeys/${authenticator.id}/delete`)
    expect(await client.html('/mypage')).toContain('パスキー</span>')
  })

  it('何も入力せずに登録 → ニックネーム設定へ進む', async () => {
    const client = new Client()
    const authenticator = await SoftAuthenticator.create()
    const optionsRes = await client.json('/auth/passkey/signup/options', {})
    expect(optionsRes.status).toBe(200)
    const { challengeId, options } = (await optionsRes.json()) as OptionsRes & { options: { user: { name: string } } }
    expect(options.user.name).toBe('Estimate Poker ユーザー')
    const res = await client.json('/auth/passkey/signup/verify', {
      challengeId,
      callbackUrl: '/projects',
      response: await authenticator.register(options, ORIGIN),
    })
    expect(await res.json()).toEqual({ redirectTo: '/setup-nickname?callbackUrl=%2Fprojects' })
    expect((await client.post('/setup-nickname', { nickname: '名無し', callbackUrl: '/projects' })).headers.get('Location')).toBe('/projects')
    expect(await client.html('/mypage')).toContain('名無し')

    // メールアドレスなしのユーザーが複数いても登録できる
    const other = await signupWithPasskey(new Client(), 'もう一人', '')
    expect(other.res.status).toBe(200)
  })

  it('入力チェック・メールアドレスの重複・ログイン中は登録できない', async () => {
    const client = new Client()
    expect((await client.json('/auth/passkey/signup/options', { nickname: 'a'.repeat(51) })).status).toBe(400)
    expect((await client.json('/auth/passkey/signup/options', { nickname: 'a', email: 'invalid' })).status).toBe(400)

    const { client: acc, email } = await account('既存')
    const dup = await client.json('/auth/passkey/signup/options', { nickname: 'b', email })
    expect(dup.status).toBe(400)
    expect(((await dup.json()) as { error: string }).error).toContain('既に登録されています')
    expect((await acc.json('/auth/passkey/signup/options', { nickname: 'c', email: uniqueEmail() })).status).toBe(400)
  })

  it('同じメールアドレスで同時に登録しても1件だけ作られる', async () => {
    const email = uniqueEmail()
    const a = new Client()
    const b = new Client()
    const optA = (await (await a.json('/auth/passkey/signup/options', { nickname: 'a', email })).json()) as OptionsRes
    const optB = (await (await b.json('/auth/passkey/signup/options', { nickname: 'b', email })).json()) as OptionsRes
    const resA = await a.json('/auth/passkey/signup/verify', {
      challengeId: optA.challengeId,
      response: await (await SoftAuthenticator.create()).register(optA.options, ORIGIN),
    })
    const resB = await b.json('/auth/passkey/signup/verify', {
      challengeId: optB.challengeId,
      response: await (await SoftAuthenticator.create()).register(optB.options, ORIGIN),
    })
    expect(resA.status).toBe(200)
    expect(resB.status).toBe(400)
    expect(b.cookies.has('ep_session')).toBe(false)
  })

  it('ゲストがパスキーで登録するとゲストをそのまま昇格する', async () => {
    const { client: host } = await account('ホスト')
    const token = await createSession(host, { name: 'ゲスト昇格テスト' })
    const g = await guest('ゲスト', token)
    const { res } = await signupWithPasskey(g, 'ゲスト改め')
    expect(res.status).toBe(200)
    const html = await g.html('/mypage')
    expect(html).toContain('ゲスト改め')
    expect(html).toContain('ゲスト昇格テスト')
    expect(html).not.toContain('ゲストとして利用中')
  })

  it('チャレンジの使い回し・取り違えはできない', async () => {
    // ゲスト昇格用のチャレンジを別のブラウザで使う
    const g = await guest('ゲスト')
    const opt = (await (await g.json('/auth/passkey/signup/options', { nickname: 'x', email: uniqueEmail() })).json()) as OptionsRes
    const other = new Client()
    const stolen = await other.json('/auth/passkey/signup/verify', {
      challengeId: opt.challengeId,
      response: await (await SoftAuthenticator.create()).register(opt.options, ORIGIN),
    })
    expect(stolen.status).toBe(400)

    // アカウントへの追加用チャレンジは新規登録に使えない
    const { client: acc } = await account('acc')
    const add = (await (await acc.json('/auth/passkey/register/options')).json()) as OptionsRes
    const res = await new Client().json('/auth/passkey/signup/verify', {
      challengeId: add.challengeId,
      response: await (await SoftAuthenticator.create()).register(add.options, ORIGIN),
    })
    expect(res.status).toBe(400)

    // 新規登録用チャレンジはアカウントへの追加に使えない
    const signup = (await (await new Client().json('/auth/passkey/signup/options', { nickname: 'y', email: uniqueEmail() })).json()) as OptionsRes
    const res2 = await acc.json('/auth/passkey/register/verify', {
      challengeId: signup.challengeId,
      response: await (await SoftAuthenticator.create()).register(signup.options, ORIGIN),
    })
    expect(res2.status).toBe(400)
  })
})
