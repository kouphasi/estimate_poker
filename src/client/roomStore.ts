// 見積もりルームの状態（hono/jsx/signal）。
// サーバーから受け取った RoomState・トースト・サーバー時刻をシグナルで持ち、
// ポーリングやAPI呼び出しなどの副作用もここに集約する。ブラウザ専用（SSRしない）。
import { computed, effect, signal } from 'hono/jsx/signal'
import { formatDays } from '../lib/estimate'
import type { RoomParticipant, RoomState } from '../shared/room'

export type Toast = { id: number; type: 'success' | 'error' | 'info'; message: string }

const POLL_VISIBLE_MS = 2000
const POLL_HIDDEN_MS = 10000
const TOAST_MS = 3200
const CLOCK_TICK_MS = 250

function formatClock(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60)
  const s = totalSeconds % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function beep() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    const ctx = new AudioCtx()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.frequency.value = 880
    gain.gain.setValueAtTime(0.15, ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.6)
    osc.connect(gain).connect(ctx.destination)
    osc.start()
    osc.stop(ctx.currentTime + 0.6)
  } catch {
    // 音が鳴らせない環境では何もしない
  }
}

export function createRoomStore(initial: RoomState, shareUrl: string) {
  const token = initial.session.shareToken

  // ---------------------------------------------------------------- state
  const room = signal<RoomState>(initial)
  const lost = signal(false)
  const toasts = signal<Toast[]>([])
  /** サーバー時刻に合わせた現在時刻（タイマーの端末間ズレ対策）。タイマー動作中だけ進める */
  const now = signal(Date.now())
  let offset = initial.serverNow - Date.now()
  let inflight = 0
  let nextToastId = 1

  // ---------------------------------------------------------------- derived
  const finalized = computed(() => room.value.session.status === 'FINALIZED')
  const votedCount = computed(() => room.value.participants.filter((p) => p.voted).length)
  const tableMessage = computed(() => {
    const { session, participants } = room.value
    const total = participants.length
    if (finalized.value) return `確定: ${formatDays(session.finalEstimate ?? 0)}`
    if (session.isRevealed) return 'カードオープン！'
    if (total > 0 && votedCount.value === total) return '全員そろいました'
    return `${votedCount.value} / ${total} 人が提出`
  })

  const timerActive = computed(() => room.value.timer !== null)
  const timerRemaining = computed(() => {
    const t = room.value.timer
    return t ? Math.max(0, Math.ceil((t.endAt - now.value) / 1000)) : 0
  })
  const timerRatio = computed(() => {
    const t = room.value.timer
    return t ? Math.min(1, timerRemaining.value / t.duration) : 0
  })
  const timerText = computed(() => (timerRemaining.value === 0 ? '時間切れ' : formatClock(timerRemaining.value)))
  const timerClass = computed(
    () => `timer ${timerRemaining.value === 0 ? 'is-expired' : timerRatio.value < 0.2 ? 'is-urgent' : ''}`,
  )
  const timerStyle = computed(() => `stroke-dashoffset:${(1 - timerRatio.value) * 97.4}`)

  // ---------------------------------------------------------------- actions
  const push = (type: Toast['type'], message: string) => {
    const id = nextToastId++
    toasts.value = [...toasts.peek(), { id, type, message }]
    setTimeout(() => {
      toasts.value = toasts.peek().filter((t) => t.id !== id)
    }, TOAST_MS)
  }

  const apply = (next: RoomState) => {
    offset = next.serverNow - Date.now()
    room.value = next
  }

  const refresh = async () => {
    // 操作中はポーリング結果で画面が巻き戻らないようにスキップ
    if (inflight > 0) return
    try {
      const res = await fetch(`/api/sessions/${token}/state`, { headers: { Accept: 'application/json' } })
      if (res.status === 404) {
        lost.value = true
        return
      }
      if (res.status === 401) {
        location.reload()
        return
      }
      if (res.ok && inflight === 0) apply((await res.json()) as RoomState)
    } catch {
      // 一時的なネットワークエラーは次のポーリングで回復
    }
  }

  const run = async (path: string, body?: unknown, method = 'POST'): Promise<boolean> => {
    inflight++
    try {
      const res = await fetch(`/api/sessions/${token}/${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      const data: unknown = await res.json().catch(() => null)
      if (!res.ok) {
        push('error', (data as { error?: string } | null)?.error || '操作に失敗しました')
        return false
      }
      apply(data as RoomState)
      return true
    } catch {
      push('error', '通信に失敗しました')
      return false
    } finally {
      inflight--
    }
  }

  const selectCard = async (value: number) => {
    // 楽観的更新
    const prev = room.peek()
    room.value = {
      ...prev,
      me: { ...prev.me, value },
      participants: prev.participants.map((p) => (p.isMe ? { ...p, voted: value > 0, value: value > 0 ? value : null } : p)),
    }
    if (!(await run('estimate', { value }))) await refresh()
  }

  const toggleReveal = () => run('reveal', { isRevealed: !room.peek().session.isRevealed })

  const kick = async (p: RoomParticipant) => {
    if (!confirm(`${p.nickname}さんをこのセッションから外しますか？`)) return
    await run(`participants/${encodeURIComponent(p.userId)}`, undefined, 'DELETE')
  }

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl)
      push('success', '共有URLをコピーしました')
    } catch {
      push('error', 'コピーできませんでした')
    }
  }

  // ---------------------------------------------------------------- effects
  /** ポーリング（タブが非表示の間は間隔を延ばす）とタイマー時計を開始する。戻り値で停止 */
  const start = () => {
    // タイマー動作中だけ時計を進める（offset はポーリングのたびに更新されるので都度読む）
    const stopClock = effect(() => {
      if (!timerActive.value) return
      const tick = () => {
        now.value = Date.now() + offset
      }
      tick()
      const id = setInterval(tick, CLOCK_TICK_MS)
      return () => clearInterval(id)
    })

    // タイマー終了の通知（同じタイマーで1回だけ）
    let notifiedFor: number | null = Number(sessionStorage.getItem(`ep_timer_${token}`)) || null
    const stopNotify = effect(() => {
      const t = room.value.timer
      const current = now.value
      if (!t || current < t.endAt || notifiedFor === t.endAt) return
      notifiedFor = t.endAt
      sessionStorage.setItem(`ep_timer_${token}`, String(t.endAt))
      // 開いた時点で既に大きく過ぎていたタイマーは通知しない
      if (current - t.endAt > 5000) return
      beep()
      if ('Notification' in window && Notification.permission === 'granted' && document.hidden) {
        new Notification('タイマー終了', { body: room.peek().session.name ?? '見積もりセッション' })
      }
      push('info', '⏰ タイマーが終了しました')
    })

    let timer: ReturnType<typeof setTimeout>
    let stopped = false
    const loop = async () => {
      await refresh()
      if (stopped) return
      timer = setTimeout(loop, document.hidden ? POLL_HIDDEN_MS : POLL_VISIBLE_MS)
    }
    timer = setTimeout(loop, POLL_VISIBLE_MS)
    const onVisible = () => {
      if (!document.hidden) {
        clearTimeout(timer)
        loop()
      }
    }
    document.addEventListener('visibilitychange', onVisible)

    return () => {
      stopped = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
      stopClock()
      stopNotify()
    }
  }

  return {
    shareUrl,
    room,
    lost,
    toasts,
    finalized,
    tableMessage,
    timerActive,
    timerText,
    timerClass,
    timerStyle,
    push,
    run,
    selectCard,
    toggleReveal,
    kick,
    copyUrl,
    start,
  }
}

export type RoomStore = ReturnType<typeof createRoomStore>
