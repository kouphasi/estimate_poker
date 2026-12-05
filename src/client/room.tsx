/** @jsxImportSource hono/jsx/dom */
// 見積もりルームのクライアントアイランド。hono/jsx/dom（React互換のhooks）で描画する。
import { render, useCallback, useEffect, useMemo, useRef, useState } from 'hono/jsx/dom'
import {
  CARD_OPTIONS,
  formatDays,
  formatEstimate,
  isValidEstimate,
  isValidFinalEstimate,
  MAX_CUSTOM_ESTIMATE,
  MAX_FINAL_ESTIMATE,
} from '../lib/estimate'
import type { RoomParticipant, RoomState } from '../shared/room'

type Toast = { id: number; type: 'success' | 'error' | 'info'; message: string }

const POLL_VISIBLE_MS = 2000
const POLL_HIDDEN_MS = 10000

// ------------------------------------------------------------------ hooks

function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([])
  const nextId = useRef(1)
  const push = useCallback((type: Toast['type'], message: string) => {
    const id = nextId.current++
    setToasts((prev) => [...prev, { id, type, message }])
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 3200)
  }, [])
  return { toasts, push }
}

/** サーバー時刻に合わせた現在時刻を返す（タイマーの端末間ズレ対策） */
function useServerClock(offset: number, active: boolean) {
  const [now, setNow] = useState(Date.now() + offset)
  useEffect(() => {
    setNow(Date.now() + offset)
    if (!active) return
    const id = setInterval(() => setNow(Date.now() + offset), 250)
    return () => clearInterval(id)
  }, [offset, active])
  return now
}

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

// ------------------------------------------------------------------ components

function Seat({
  p,
  revealed,
  canKick,
  onKick,
}: {
  p: RoomParticipant
  revealed: boolean
  canKick: boolean
  onKick: (p: RoomParticipant) => void
}) {
  const showFace = p.voted && (revealed || p.isMe)
  const cls = ['seat-card', p.voted ? 'is-voted' : 'is-empty', showFace ? 'is-flipped' : '', p.isMe ? 'is-me' : '']
    .filter(Boolean)
    .join(' ')
  return (
    <li class="seat">
      <div class={cls} aria-label={p.voted ? (showFace && p.value !== null ? formatEstimate(p.value) : '提出済み') : '未提出'}>
        <div class="seat-card-inner">
          <div class="seat-card-back">{p.voted ? '' : '?'}</div>
          <div class="seat-card-front">{p.value !== null ? formatEstimate(p.value) : ''}</div>
        </div>
      </div>
      <div class="seat-name">
        {p.isOwner && (
          <span class="crown" title="オーナー">
            ★
          </span>
        )}
        <span class="clamp-1">{p.nickname}</span>
        {p.isMe && <span class="you">あなた</span>}
      </div>
      {canKick && !p.isMe && (
        <button type="button" class="seat-kick" title={`${p.nickname}さんを外す`} onClick={() => onKick(p)}>
          ×
        </button>
      )}
    </li>
  )
}

function TimerBadge({ timer, now }: { timer: RoomState['timer']; now: number }) {
  if (!timer) return null
  const remaining = Math.max(0, Math.ceil((timer.endAt - now) / 1000))
  const ratio = Math.min(1, remaining / timer.duration)
  const expired = remaining === 0
  return (
    <div class={`timer ${expired ? 'is-expired' : ratio < 0.2 ? 'is-urgent' : ''}`} role="timer">
      <svg viewBox="0 0 36 36" class="timer-ring" aria-hidden="true">
        <circle cx="18" cy="18" r="15.5" class="timer-track" />
        <circle cx="18" cy="18" r="15.5" class="timer-progress" style={`stroke-dashoffset:${(1 - ratio) * 97.4}`} />
      </svg>
      <span class="timer-text">{expired ? '時間切れ' : formatClock(remaining)}</span>
    </div>
  )
}

function Results({ room }: { room: RoomState }) {
  const { stats, session } = room
  const maxCount = stats ? Math.max(...stats.distribution.map((d) => d.count)) : 0
  return (
    <section class="card stack">
      <h2>見積もり結果</h2>
      {session.finalEstimate !== null && (
        <div class="final-banner">
          <span class="muted small">確定工数</span>
          <strong>{formatDays(session.finalEstimate)}</strong>
        </div>
      )}
      {!session.isRevealed ? (
        <p class="muted small center">カードが公開されると集計結果が表示されます。</p>
      ) : !stats ? (
        <p class="muted small center">提出された見積もりはありません。</p>
      ) : (
        <>
          {stats.consensus && <div class="consensus">🎉 全員一致！</div>}
          <div class="stat-grid">
            <div class="stat">
              <span>平均</span>
              <strong>{formatDays(stats.average)}</strong>
            </div>
            <div class="stat">
              <span>中央値</span>
              <strong>{formatDays(stats.median)}</strong>
            </div>
            <div class="stat">
              <span>最小</span>
              <strong>{formatDays(stats.min)}</strong>
            </div>
            <div class="stat">
              <span>最大</span>
              <strong>{formatDays(stats.max)}</strong>
            </div>
          </div>
          <ul class="dist">
            {stats.distribution.map((d) => (
              <li>
                <span class="dist-label">{formatEstimate(d.value)}</span>
                <span class="dist-bar">
                  <span style={`width:${(d.count / maxCount) * 100}%`} />
                </span>
                <span class="dist-count">{d.count}票</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

function Controls({
  room,
  run,
  push,
}: {
  room: RoomState
  run: (path: string, body?: unknown, method?: string) => Promise<boolean>
  push: (type: Toast['type'], message: string) => void
}) {
  const [minutes, setMinutes] = useState('3')
  const [seconds, setSeconds] = useState('0')
  const [finalInput, setFinalInput] = useState('')
  const finalized = room.session.status === 'FINALIZED'
  const timerRunning = room.timer !== null

  const startTimer = async (totalSeconds: number) => {
    if (!Number.isInteger(totalSeconds) || totalSeconds <= 0 || totalSeconds > 3600) {
      push('error', 'タイマーは1秒〜60分で指定してください')
      return
    }
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission().catch(() => undefined)
    }
    await run('timer', { seconds: totalSeconds })
  }

  const finalize = async (e: Event) => {
    e.preventDefault()
    const value = Number(finalInput)
    if (!isValidFinalEstimate(value)) {
      push('error', `確定工数は0より大きく${MAX_FINAL_ESTIMATE}日以下で入力してください`)
      return
    }
    if (await run('finalize', { finalEstimate: value })) {
      setFinalInput('')
      push('success', '工数を確定しました')
    }
  }

  return (
    <section class="card stack controls">
      <div class="section-head">
        <h2>進行</h2>
        <span class="badge badge-accent">オーナー</span>
      </div>

      {!finalized && (
        <button
          type="button"
          class={`btn btn-block ${room.session.isRevealed ? 'btn-secondary' : 'btn-primary'}`}
          onClick={() => run('reveal', { isRevealed: !room.session.isRevealed })}
        >
          {room.session.isRevealed ? 'カードを伏せる' : 'カードを公開する'}
        </button>
      )}

      <div class="control-group">
        <h3>タイマー</h3>
        <div class="preset-row">
          {[1, 3, 5, 10].map((m) => (
            <button type="button" class="chip" onClick={() => startTimer(m * 60)}>
              {m}分
            </button>
          ))}
        </div>
        <div class="input-row">
          <input
            class="input"
            type="number"
            min="0"
            max="60"
            value={minutes}
            aria-label="分"
            onInput={(e: Event) => setMinutes((e.target as HTMLInputElement).value)}
          />
          <span class="muted">分</span>
          <input
            class="input"
            type="number"
            min="0"
            max="59"
            value={seconds}
            aria-label="秒"
            onInput={(e: Event) => setSeconds((e.target as HTMLInputElement).value)}
          />
          <span class="muted">秒</span>
        </div>
        <div class="button-row">
          <button type="button" class="btn btn-secondary btn-sm" onClick={() => startTimer(Number(minutes) * 60 + Number(seconds))}>
            {timerRunning ? 'リスタート' : '開始'}
          </button>
          <button type="button" class="btn btn-ghost btn-sm" disabled={!timerRunning} onClick={() => run('timer', { seconds: null })}>
            停止
          </button>
        </div>
      </div>

      {!finalized ? (
        <form class="control-group" onSubmit={finalize}>
          <h3>工数を確定</h3>
          {room.stats && (
            <div class="preset-row">
              <button type="button" class="chip" onClick={() => setFinalInput(String(Math.round(room.stats!.median * 100) / 100))}>
                中央値 {formatDays(room.stats.median)}
              </button>
              <button type="button" class="chip" onClick={() => setFinalInput(String(Math.round(room.stats!.average * 100) / 100))}>
                平均 {formatDays(room.stats.average)}
              </button>
            </div>
          )}
          <div class="input-row">
            <input
              class="input"
              type="number"
              step="any"
              min="0"
              max={MAX_FINAL_ESTIMATE}
              placeholder="日数"
              value={finalInput}
              aria-label="確定工数（日）"
              onInput={(e: Event) => setFinalInput((e.target as HTMLInputElement).value)}
            />
            <button type="submit" class="btn btn-success">
              確定
            </button>
          </div>
        </form>
      ) : null}

      <button
        type="button"
        class="btn btn-ghost btn-sm"
        onClick={async () => {
          if (!confirm('全員の見積もりをリセットして再投票しますか？')) return
          if (await run('reset')) push('info', '見積もりをリセットしました')
        }}
      >
        ↺ リセットして再投票
      </button>
    </section>
  )
}

function Hand({ room, onSelect }: { room: RoomState; onSelect: (value: number) => void }) {
  const [custom, setCustom] = useState('')
  const disabled = room.session.status === 'FINALIZED'
  const myValue = room.me.value
  const isCustom = myValue > 0 && !CARD_OPTIONS.some((c) => c.value === myValue)

  const submitCustom = (e: Event) => {
    e.preventDefault()
    const value = Number(custom)
    if (!isValidEstimate(value)) return
    onSelect(value)
    setCustom('')
  }

  return (
    <section class="hand-wrap">
      <div class="hand-head">
        <h2>カードを選ぶ</h2>
        <span class="muted small">
          {disabled
            ? 'このセッションは確定済みです'
            : myValue > 0
              ? `選択中: ${formatEstimate(myValue)}（もう一度押すと取り消し）`
              : '1日 = 8時間で換算'}
        </span>
      </div>
      <div class="hand" role="group" aria-label="見積もりカード">
        {CARD_OPTIONS.map((card) => (
          <button
            type="button"
            class={`poker-card ${myValue === card.value ? 'is-selected' : ''}`}
            disabled={disabled}
            aria-pressed={myValue === card.value}
            title={card.hint}
            onClick={() => onSelect(myValue === card.value ? 0 : card.value)}
          >
            <span class="poker-card-corner">{card.label}</span>
            <span class="poker-card-value">{card.label}</span>
            <span class="poker-card-hint">{card.hint}</span>
          </button>
        ))}
        <form class={`poker-card poker-card-custom ${isCustom ? 'is-selected' : ''}`} onSubmit={submitCustom}>
          <span class="poker-card-corner">?</span>
          {isCustom && <span class="poker-card-value small">{formatEstimate(myValue)}</span>}
          <input
            type="number"
            step="0.25"
            min="0"
            max={MAX_CUSTOM_ESTIMATE}
            placeholder="日数"
            value={custom}
            disabled={disabled}
            aria-label="自由入力（日数）"
            onInput={(e: Event) => setCustom((e.target as HTMLInputElement).value)}
          />
          <button type="submit" class="btn btn-sm btn-primary" disabled={disabled || !isValidEstimate(Number(custom))}>
            出す
          </button>
        </form>
      </div>
    </section>
  )
}

function App({ initial, shareUrl }: { initial: RoomState; shareUrl: string }) {
  const [room, setRoom] = useState<RoomState>(initial)
  const [offset, setOffset] = useState(initial.serverNow - Date.now())
  const [lost, setLost] = useState(false)
  const { toasts, push } = useToasts()
  const token = initial.session.shareToken
  const inflight = useRef(0)

  const apply = useCallback((next: RoomState) => {
    setRoom(next)
    setOffset(next.serverNow - Date.now())
  }, [])

  const refresh = useCallback(async () => {
    // 操作中はポーリング結果で画面が巻き戻らないようにスキップ
    if (inflight.current > 0) return
    try {
      const res = await fetch(`/api/sessions/${token}/state`, { headers: { Accept: 'application/json' } })
      if (res.status === 404) {
        setLost(true)
        return
      }
      if (res.status === 401) {
        location.reload()
        return
      }
      if (res.ok && inflight.current === 0) apply(await res.json())
    } catch {
      // 一時的なネットワークエラーは次のポーリングで回復
    }
  }, [token, apply])

  // ポーリング（タブが非表示の間は間隔を延ばす）
  useEffect(() => {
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
    }
  }, [refresh])

  const run = useCallback(
    async (path: string, body?: unknown, method = 'POST'): Promise<boolean> => {
      inflight.current++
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
        inflight.current--
      }
    },
    [token, apply, push],
  )

  const selectCard = useCallback(
    async (value: number) => {
      // 楽観的更新
      setRoom((prev) => ({
        ...prev,
        me: { ...prev.me, value },
        participants: prev.participants.map((p) => (p.isMe ? { ...p, voted: value > 0, value: value > 0 ? value : null } : p)),
      }))
      const ok = await run('estimate', { value })
      if (!ok) refresh()
    },
    [run, refresh],
  )

  const kick = useCallback(
    async (p: RoomParticipant) => {
      if (!confirm(`${p.nickname}さんをこのセッションから外しますか？`)) return
      await run(`participants/${encodeURIComponent(p.userId)}`, undefined, 'DELETE')
    },
    [run],
  )

  // タイマー終了の通知（同じタイマーで1回だけ）
  const now = useServerClock(offset, room.timer !== null)
  const notifiedFor = useRef<number | null>(Number(sessionStorage.getItem(`ep_timer_${token}`)) || null)
  useEffect(() => {
    const t = room.timer
    if (!t || now < t.endAt || notifiedFor.current === t.endAt) return
    notifiedFor.current = t.endAt
    sessionStorage.setItem(`ep_timer_${token}`, String(t.endAt))
    // 開いた時点で既に大きく過ぎていたタイマーは通知しない
    if (now - t.endAt > 5000) return
    beep()
    if ('Notification' in window && Notification.permission === 'granted' && document.hidden) {
      new Notification('タイマー終了', { body: room.session.name ?? '見積もりセッション' })
    }
    push('info', '⏰ タイマーが終了しました')
  }, [now, room.timer, token, push, room.session.name])

  const votedCount = useMemo(() => room.participants.filter((p) => p.voted).length, [room.participants])
  const total = room.participants.length
  const finalized = room.session.status === 'FINALIZED'

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl)
      push('success', '共有URLをコピーしました')
    } catch {
      push('error', 'コピーできませんでした')
    }
  }

  if (lost) {
    return (
      <div class="container narrow">
        <div class="card center stack">
          <h1>このセッションは削除されました</h1>
          <a href="/mypage" class="btn btn-primary">
            マイページへ
          </a>
        </div>
      </div>
    )
  }

  let tableMessage: string
  if (finalized) tableMessage = `確定: ${formatDays(room.session.finalEstimate ?? 0)}`
  else if (room.session.isRevealed) tableMessage = 'カードオープン！'
  else if (total > 0 && votedCount === total) tableMessage = '全員そろいました'
  else tableMessage = `${votedCount} / ${total} 人が提出`

  return (
    <div class="container room">
      <div class="room-head">
        <div class="room-title">
          {room.session.project && (
            <a href={`/projects/${room.session.project.id}`} class="back-link">
              ← {room.session.project.name}
            </a>
          )}
          <h1>{room.session.name || '見積もりセッション'}</h1>
          <div class="room-badges">
            {finalized ? (
              <span class="badge badge-success">確定済み</span>
            ) : room.session.isRevealed ? (
              <span class="badge badge-accent">公開中</span>
            ) : (
              <span class="badge badge-info">見積もり中</span>
            )}
            <span class="muted small">
              {room.me.nickname} として参加中{room.me.isGuest ? '（ゲスト）' : ''}
            </span>
          </div>
        </div>
        <div class="copy-field share">
          <input class="input" value={shareUrl} readonly aria-label="共有URL" onFocus={(e: Event) => (e.target as HTMLInputElement).select()} />
          <button type="button" class="btn btn-primary" onClick={copyUrl}>
            URLをコピー
          </button>
        </div>
      </div>

      <div class="room-grid">
        <div class="room-main">
          <section class={`felt ${room.session.isRevealed ? 'is-revealed' : ''}`}>
            <div class="felt-center">
              <TimerBadge timer={room.timer} now={now} />
              <p class="felt-message">{tableMessage}</p>
              {room.me.canControl && !finalized && (
                <button type="button" class="btn btn-light" onClick={() => run('reveal', { isRevealed: !room.session.isRevealed })}>
                  {room.session.isRevealed ? 'カードを伏せる' : 'カードを公開'}
                </button>
              )}
            </div>
            <ul class="seats">
              {room.participants.map((p) => (
                <Seat p={p} revealed={room.session.isRevealed} canKick={room.me.canControl} onKick={kick} />
              ))}
            </ul>
          </section>
          <Hand room={room} onSelect={selectCard} />
        </div>

        <aside class="room-side stack">
          <Results room={room} />
          {room.me.canControl && <Controls room={room} run={run} push={push} />}
        </aside>
      </div>

      <div class="toast-region">
        {toasts.map((t) => (
          <div class={`toast toast-${t.type}`} role="status">
            {t.message}
          </div>
        ))}
      </div>
    </div>
  )
}

// ------------------------------------------------------------------ mount

const root = document.getElementById('room-root')
const dataEl = document.getElementById('room-data')
if (root && dataEl?.textContent) {
  const initial = JSON.parse(dataEl.textContent) as RoomState
  root.textContent = ''
  render(<App initial={initial} shareUrl={root.dataset.shareUrl ?? location.href} />, root)
}
