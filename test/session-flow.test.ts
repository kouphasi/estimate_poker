import { describe, expect, it } from 'vitest'
import type { RoomState } from '../src/shared/room'
import { account, Client, createSession, guest, loginWithPasskey } from './helpers'

async function state(client: Client, token: string): Promise<RoomState> {
  const res = await client.api(`/sessions/${token}/state`)
  expect(res.status).toBe(200)
  return res.json()
}

describe('ゲスト', () => {
  it('招待URLからニックネームで参加してマイページを開ける', async () => {
    const client = await guest('たなか')
    expect(client.cookies.has('ep_session')).toBe(true)
    const html = await client.html('/mypage')
    expect(html).toContain('こんにちは、たなかさん')
  })

  it('未ログインでマイページを開くとトップへ', async () => {
    const res = await new Client().get('/mypage')
    expect(res.status).toBe(302)
    expect(res.headers.get('Location')).toBe('/?callbackUrl=%2Fmypage')
  })

  it('招待URL以外からはゲスト登録できない', async () => {
    const client = new Client()
    const res = await client.post('/auth/guest', { nickname: 'たなか' })
    expect(res.status).toBe(404)
    expect(client.cookies.has('ep_session')).toBe(false)
    const landing = await client.html('/')
    expect(landing).not.toContain('action="/auth/guest"')
  })

  it('存在しない招待URLからはゲスト登録できない', async () => {
    const client = new Client()
    const res = await client.post('/estimate/unknown-token/join', { nickname: 'たなか' })
    expect(res.status).toBe(404)
    expect(client.cookies.has('ep_session')).toBe(false)
  })

  it('空のニックネームは拒否', async () => {
    const { client: owner } = await account('オーナー')
    const token = await createSession(owner)
    const client = new Client()
    const res = await client.post(`/estimate/${token}/join`, { nickname: '  ' })
    expect(res.status).toBe(400)
    expect(client.cookies.has('ep_session')).toBe(false)
  })

  it('ログアウトでセッションが無効になる', async () => {
    const client = await guest('たなか')
    const token = client.cookies.get('ep_session')!
    await client.post('/logout')
    const stale = new Client()
    stale.cookies.set('ep_session', token)
    expect((await stale.get('/mypage')).status).toBe(302)
  })
})

describe('見積もりセッション', () => {
  it('作成 → 参加 → 投票 → 公開 → 確定 → 再投票', async () => {
    const { client: owner } = await account('オーナー')
    const token = await createSession(owner, { name: 'ログイン画面' })

    // ルームページに初期データが埋め込まれる
    const roomHtml = await owner.html(`/estimate/${token}`)
    expect(roomHtml).toContain('id="room-data"')
    expect(roomHtml).toContain('og:title')

    // 未ログインは参加フォーム
    const visitor = new Client()
    const joinHtml = await visitor.html(`/estimate/${token}`)
    expect(joinHtml).toContain('ゲストとして参加')
    const joinRes = await visitor.post(`/estimate/${token}/join`, { nickname: 'メンバー' })
    expect(joinRes.headers.get('Location')).toBe(`/estimate/${token}`)

    let s = await state(owner, token)
    expect(s.participants.map((p) => p.nickname)).toEqual(['オーナー', 'メンバー'])
    expect(s.me.canControl).toBe(true)

    // 投票
    expect((await owner.api(`/sessions/${token}/estimate`, 'POST', { value: 2 })).status).toBe(200)
    expect((await visitor.api(`/sessions/${token}/estimate`, 'POST', { value: 0.5 })).status).toBe(200)
    expect((await visitor.api(`/sessions/${token}/estimate`, 'POST', { value: 99 })).status).toBe(400)

    // 公開前は他人の値が見えない
    const vs = await state(visitor, token)
    expect(vs.me.canControl).toBe(false)
    expect(vs.stats).toBeNull()
    const ownerAsSeenByVisitor = vs.participants.find((p) => p.nickname === 'オーナー')!
    expect(ownerAsSeenByVisitor.voted).toBe(true)
    expect(ownerAsSeenByVisitor.value).toBeNull()
    expect(vs.participants.find((p) => p.isMe)!.value).toBe(0.5)

    // 参加者はオーナー操作できない
    expect((await visitor.api(`/sessions/${token}/reveal`, 'POST', { isRevealed: true })).status).toBe(403)
    expect((await visitor.api(`/sessions/${token}/finalize`, 'POST', { finalEstimate: 1 })).status).toBe(403)

    // 公開
    s = await (await owner.api(`/sessions/${token}/reveal`, 'POST', { isRevealed: true })).json()
    expect(s.session.isRevealed).toBe(true)
    expect(s.stats).toMatchObject({ count: 2, average: 1.25, median: 1.25, min: 0.5, max: 2 })
    expect((await state(visitor, token)).participants.map((p) => p.value)).toEqual([2, 0.5])

    // タイマー
    s = await (await owner.api(`/sessions/${token}/timer`, 'POST', { seconds: 60 })).json()
    expect(s.timer?.duration).toBe(60)
    expect(s.timer!.endAt - s.serverNow).toBeGreaterThan(55_000)
    expect((await owner.api(`/sessions/${token}/timer`, 'POST', { seconds: 0 })).status).toBe(400)
    s = await (await owner.api(`/sessions/${token}/timer`, 'POST', { seconds: null })).json()
    expect(s.timer).toBeNull()

    // 確定
    expect((await owner.api(`/sessions/${token}/finalize`, 'POST', { finalEstimate: 0 })).status).toBe(400)
    s = await (await owner.api(`/sessions/${token}/finalize`, 'POST', { finalEstimate: 1.5 })).json()
    expect(s.session).toMatchObject({ status: 'FINALIZED', finalEstimate: 1.5 })
    expect((await visitor.api(`/sessions/${token}/estimate`, 'POST', { value: 1 })).status).toBe(409)

    // 再投票
    s = await (await owner.api(`/sessions/${token}/reset`, 'POST')).json()
    expect(s.session).toMatchObject({ status: 'ACTIVE', finalEstimate: null, isRevealed: false })
    expect(s.participants.every((p) => !p.voted)).toBe(true)
  })

  it('オーナーは参加者を外せる', async () => {
    const { client: owner } = await account('オーナー')
    const token = await createSession(owner)
    const member = new Client()
    await member.post(`/estimate/${token}/join`, { nickname: 'メンバー' })
    const memberId = (await state(member, token)).me.userId
    const res = await owner.api(`/sessions/${token}/participants/${memberId}`, 'DELETE')
    expect(((await res.json()) as RoomState).participants).toHaveLength(1)
    expect((await owner.api(`/sessions/${token}/participants/${(await state(owner, token)).me.userId}`, 'DELETE')).status).toBe(400)
  })

  it('オーナーのみ削除でき、削除後は404', async () => {
    const { client: owner } = await account('オーナー')
    const token = await createSession(owner)
    const other = await guest('他人')
    await other.post(`/sessions/${token}/delete`)
    expect((await owner.get(`/estimate/${token}`)).status).toBe(200)
    await owner.post(`/sessions/${token}/delete`)
    expect((await owner.get(`/estimate/${token}`)).status).toBe(404)
    expect((await owner.api(`/sessions/${token}/state`)).status).toBe(404)
  })

  it('未ログインの API 呼び出しは 401', async () => {
    const { client: owner } = await account('オーナー')
    const token = await createSession(owner)
    expect((await new Client().api(`/sessions/${token}/state`)).status).toBe(401)
  })
})

describe('セキュリティ', () => {
  it('クロスオリジンのフォーム送信は拒否（CSRF）', async () => {
    const client = await guest('たなか')
    const res = await client.post('/sessions/new', { name: 'x' }, 'https://evil.example')
    expect(res.status).toBe(403)
  })

  it('callbackUrl で外部へリダイレクトしない', async () => {
    const { client, authenticator } = await account('a')
    await client.post('/logout')
    const res = await loginWithPasskey(client, authenticator, '//evil.example')
    expect(await res.json()).toEqual({ redirectTo: '/mypage' })
  })
})
