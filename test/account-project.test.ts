import { describe, expect, it } from 'vitest'
import type { RoomState } from '../src/shared/room'
import { account, Client, createSession, guest, loginWithPasskey, signupWithPasskey } from './helpers'

describe('アカウント', () => {
  it('パスキーで登録 → ログアウト → パスキーでログイン', async () => {
    const { client, authenticator } = await account('すずき')
    await client.post('/logout')
    expect(client.cookies.has('ep_session')).toBe(false)
    const res = await loginWithPasskey(client, authenticator, '/projects')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ redirectTo: '/projects' })
    expect((await client.get('/projects')).status).toBe(200)
  })

  it('メールアドレス・パスワードでのログイン・登録はできない', async () => {
    const client = new Client()
    expect((await client.post('/login', { email: 'a@example.com', password: 'password123' })).status).toBe(404)
    expect((await client.post('/register', { nickname: 'a', email: 'a@example.com', password: 'password123', passwordConfirm: 'password123' })).status).toBe(404)
    expect((await client.get('/auth/google')).status).toBe(404)
    const login = await client.html('/login')
    expect(login).not.toContain('type="password"')
    expect(login).not.toContain('type="email"')
    const register = await client.html('/register')
    expect(register).not.toContain('type="password"')
    expect(register).not.toContain('type="email"')
  })

  it('ゲストが登録するとセッションを引き継ぐ', async () => {
    const client = await guest('ゲスト')
    const token = await createSession(client, { name: '引き継ぎテスト' })
    await signupWithPasskey(client, 'ゲスト')
    const html = await client.html('/mypage')
    expect(html).toContain('引き継ぎテスト')
    expect(html).not.toContain('ゲストとして利用中')
    const state = (await (await client.api(`/sessions/${token}/state`)).json()) as RoomState
    expect(state.me.canControl).toBe(true)
  })

  it('ゲストが既存アカウントにログインするとデータを統合する', async () => {
    const { client: acc, authenticator } = await account('本人')
    await acc.post('/logout')
    const g = await guest('一時')
    const token = await createSession(g, { name: '統合テスト' })
    await loginWithPasskey(g, authenticator)
    expect(await g.html('/mypage')).toContain('統合テスト')
    expect(((await (await g.api(`/sessions/${token}/state`)).json()) as RoomState).me.nickname).toBe('本人')
  })
})

describe('プロジェクト', () => {
  async function createProject(client: Client, name = 'ECサイト'): Promise<string> {
    const res = await client.post('/projects/new', { name, description: '説明' })
    const id = res.headers.get('Location')?.match(/^\/projects\/([\w-]+)$/)?.[1]
    if (!id) throw new Error(`project create failed: ${res.status}`)
    return id
  }

  it('ゲストはプロジェクト機能を使えない', async () => {
    const g = await guest('ゲスト')
    const res = await g.get('/projects')
    expect(res.status).toBe(302)
    expect(res.headers.get('Location')).toMatch(/^\/login/)
  })

  it('作成・更新・バリデーション', async () => {
    const { client } = await account('オーナー')
    expect((await client.post('/projects/new', { name: '' })).status).toBe(400)
    const id = await createProject(client)
    await client.post(`/projects/${id}/edit`, { name: '新しい名前', description: '' })
    expect(await client.html(`/projects/${id}`)).toContain('新しい名前')
    expect(await client.html('/projects')).toContain('新しい名前')
  })

  it('招待 → 参加申請 → 承認 → メンバーとして閲覧・セッション作成', async () => {
    const { client: owner } = await account('オーナー')
    const id = await createProject(owner)
    const { client: member } = await account('メンバー')

    // 非メンバーは見られない
    expect((await member.get(`/projects/${id}`)).status).toBe(404)

    await owner.post(`/projects/${id}/invite`)
    const inviteToken = (await owner.html(`/projects/${id}`)).match(/\/invite\/([\w-]+)/)![1]

    // メンバーは招待の再発行などオーナー操作ができない（そもそも非メンバー）
    expect(await member.html(`/invite/${inviteToken}`)).toContain('参加を申請する')
    await member.post(`/invite/${inviteToken}`)
    expect(await member.html(`/invite/${inviteToken}`)).toContain('参加申請済み')

    const ownerPage = await owner.html(`/projects/${id}`)
    const requestId = ownerPage.match(/\/requests\/([\w-]+)\/approve/)![1]
    await owner.post(`/projects/${id}/requests/${requestId}/approve`)

    const memberPage = await member.html(`/projects/${id}`)
    expect(memberPage).toContain('プロジェクトから退出')
    expect(memberPage).not.toContain('プロジェクト設定')

    // メンバーはセッションを作れるが、プロジェクトの編集はできない
    const res = await member.post(`/projects/${id}/sessions`, { name: 'メンバーのセッション' })
    expect(res.headers.get('Location')).toMatch(/^\/estimate\//)
    await member.post(`/projects/${id}/edit`, { name: '乗っ取り' })
    expect(await owner.html(`/projects/${id}`)).not.toContain('乗っ取り')

    // プロジェクトオーナーはメンバーのセッションも操作できる
    const token = res.headers.get('Location')!.split('/').pop()!
    await owner.get(`/estimate/${token}`)
    expect(((await (await owner.api(`/sessions/${token}/state`)).json()) as RoomState).me.canControl).toBe(true)

    // 招待URL再発行で古いURLは無効
    await owner.post(`/projects/${id}/invite`)
    expect((await member.get(`/invite/${inviteToken}`)).status).toBe(404)
  })

  it('削除するとセッションも消える', async () => {
    const { client } = await account('オーナー')
    const id = await createProject(client)
    const token = await createSession(client, { name: 'p', projectId: id })
    await client.post(`/projects/${id}/delete`)
    expect((await client.get(`/projects/${id}`)).status).toBe(404)
    expect((await client.get(`/estimate/${token}`)).status).toBe(404)
  })

  it('メンバーでないプロジェクトにはセッションを作れない', async () => {
    const { client: owner } = await account('オーナー')
    const id = await createProject(owner)
    const { client: other } = await account('他人')
    const res = await other.post('/sessions/new', { name: 'x', projectId: id })
    expect(res.status).toBe(400)
  })
})
