import { Hono, type Context } from 'hono'
import { HTTPException } from 'hono/http-exception'
import {
  finalizeSession,
  removeParticipant,
  resetSession,
  setRevealed,
  setTimer,
  upsertEstimate,
} from '../db/sessions'
import type { AppEnv } from '../env'
import { isValidEstimate, isValidFinalEstimate, MAX_CUSTOM_ESTIMATE, MAX_FINAL_ESTIMATE } from '../lib/estimate'
import { buildRoomState, canControlSession, loadSession, type LoadedSession } from '../services/room'

/** タイマーの最大値（1時間） */
const MAX_TIMER_SECONDS = 60 * 60

export const apiRoutes = new Hono<AppEnv>()

function fail(status: 400 | 401 | 403 | 404 | 409, message: string): never {
  throw new HTTPException(status, { res: Response.json({ error: message }, { status }) })
}

async function readJson(c: Context<AppEnv>): Promise<Record<string, unknown>> {
  try {
    const body = await c.req.json()
    return body && typeof body === 'object' ? (body as Record<string, unknown>) : {}
  } catch {
    fail(400, 'リクエストの形式が正しくありません')
  }
}

async function context(c: Context<AppEnv>, opts: { control?: boolean } = {}) {
  const user = c.get('user')
  if (!user) fail(401, 'ログインが必要です')
  const session = await loadSession(c.var.db, c.req.param('shareToken') ?? '')
  if (!session) fail(404, 'セッションが見つかりません')
  if (opts.control && !canControlSession(session, user.id)) fail(403, 'この操作はセッションのオーナーのみ可能です')
  return { user, session }
}

function assertActive(session: LoadedSession) {
  if (session.status === 'FINALIZED') fail(409, 'このセッションは確定済みです')
}

async function respondState(c: Context<AppEnv>) {
  // 更新後の最新状態を返す（クライアントは即座に画面へ反映できる）
  const { user, session } = await context(c)
  return c.json(await buildRoomState(c.var.db, session, user), 200, { 'Cache-Control': 'no-store' })
}

// 状態の取得（ポーリング）
apiRoutes.get('/sessions/:shareToken/state', (c) => respondState(c))

// 見積もりの提出（value: 0 で取り消し）
apiRoutes.post('/sessions/:shareToken/estimate', async (c) => {
  const { user, session } = await context(c)
  assertActive(session)
  const { value } = await readJson(c)
  if (value !== 0 && !isValidEstimate(value)) {
    fail(400, `見積もりは0より大きく${MAX_CUSTOM_ESTIMATE}日以下で入力してください`)
  }
  await upsertEstimate(c.var.db, session.id, user.id, value as number)
  return respondState(c)
})

// カードの公開 / 非公開
apiRoutes.post('/sessions/:shareToken/reveal', async (c) => {
  const { session } = await context(c, { control: true })
  assertActive(session)
  const { isRevealed } = await readJson(c)
  if (typeof isRevealed !== 'boolean') fail(400, 'isRevealed を指定してください')
  await setRevealed(c.var.db, session.id, isRevealed)
  return respondState(c)
})

// 工数の確定
apiRoutes.post('/sessions/:shareToken/finalize', async (c) => {
  const { session } = await context(c, { control: true })
  assertActive(session)
  const { finalEstimate } = await readJson(c)
  if (!isValidFinalEstimate(finalEstimate)) {
    fail(400, `確定工数は0より大きく${MAX_FINAL_ESTIMATE}日以下で入力してください`)
  }
  await finalizeSession(c.var.db, session.id, finalEstimate)
  return respondState(c)
})

// 再投票（全員の見積もりをリセット）
apiRoutes.post('/sessions/:shareToken/reset', async (c) => {
  const { session } = await context(c, { control: true })
  await resetSession(c.var.db, session.id)
  return respondState(c)
})

// 共有タイマー: { seconds: number } で開始、{ seconds: null } で停止
apiRoutes.post('/sessions/:shareToken/timer', async (c) => {
  const { session } = await context(c, { control: true })
  const { seconds } = await readJson(c)
  if (seconds === null) {
    await setTimer(c.var.db, session.id, null)
  } else {
    if (typeof seconds !== 'number' || !Number.isInteger(seconds) || seconds <= 0 || seconds > MAX_TIMER_SECONDS) {
      fail(400, 'タイマーは1秒〜60分で指定してください')
    }
    await setTimer(c.var.db, session.id, { endAt: Date.now() + seconds * 1000, duration: seconds })
  }
  return respondState(c)
})

// 参加者を外す（オーナーのみ。自分自身は外せない）
apiRoutes.delete('/sessions/:shareToken/participants/:userId', async (c) => {
  const { user, session } = await context(c, { control: true })
  const target = c.req.param('userId')
  if (target === user.id) fail(400, '自分自身は外せません')
  await removeParticipant(c.var.db, session.id, target)
  return respondState(c)
})

apiRoutes.notFound((c) => c.json({ error: 'Not Found' }, 404))
