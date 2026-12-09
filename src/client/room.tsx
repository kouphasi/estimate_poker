/** @jsxImportSource hono/jsx/dom */
// 見積もりルームのクライアントアイランド。状態は hono/jsx/signal のシグナル（roomStore.ts）で管理する。
// コンポーネントは .value を読んだシグナルが変わったときだけ再描画され、
// シグナルを子要素・属性に直接渡した箇所（タイマー表示など）はそのテキスト／属性だけが更新される。
import { render } from 'hono/jsx/dom'
import { computed, signal } from 'hono/jsx/signal'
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
import { createRoomStore, type RoomStore } from './roomStore'

const inputValue = (e: Event) => (e.target as HTMLInputElement).value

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

/** 残り時間は毎秒4回変わるので、シグナルを属性・子要素に直接渡してその部分だけ更新する */
function TimerBadge({ store }: { store: RoomStore }) {
  if (!store.timerActive.value) return null
  return (
    <div class={store.timerClass} role="timer">
      <svg viewBox="0 0 36 36" class="timer-ring" aria-hidden="true">
        <circle cx="18" cy="18" r="15.5" class="timer-track" />
        <circle cx="18" cy="18" r="15.5" class="timer-progress" style={store.timerStyle} />
      </svg>
      <span class="timer-text">{store.timerText}</span>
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

function Controls({ room, store }: { room: RoomState; store: RoomStore }) {
  // フォーム入力はコンポーネントローカルのシグナル。value に直接渡すので入力中は再描画されない
  const minutes = signal('3')
  const seconds = signal('0')
  const finalInput = signal('')
  const { run, push } = store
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
    const value = Number(finalInput.value)
    if (!isValidFinalEstimate(value)) {
      push('error', `確定工数は0より大きく${MAX_FINAL_ESTIMATE}日以下で入力してください`)
      return
    }
    if (await run('finalize', { finalEstimate: value })) {
      finalInput.value = ''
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
          onClick={store.toggleReveal}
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
            onInput={(e: Event) => (minutes.value = inputValue(e))}
          />
          <span class="muted">分</span>
          <input
            class="input"
            type="number"
            min="0"
            max="59"
            value={seconds}
            aria-label="秒"
            onInput={(e: Event) => (seconds.value = inputValue(e))}
          />
          <span class="muted">秒</span>
        </div>
        <div class="button-row">
          <button
            type="button"
            class="btn btn-secondary btn-sm"
            onClick={() => startTimer(Number(minutes.value) * 60 + Number(seconds.value))}
          >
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
              <button type="button" class="chip" onClick={() => (finalInput.value = String(Math.round(room.stats!.median * 100) / 100))}>
                中央値 {formatDays(room.stats.median)}
              </button>
              <button type="button" class="chip" onClick={() => (finalInput.value = String(Math.round(room.stats!.average * 100) / 100))}>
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
              onInput={(e: Event) => (finalInput.value = inputValue(e))}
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
  const custom = signal('')
  const disabled = room.session.status === 'FINALIZED'
  // computed は再描画のたびに最新の fn で評価し直されるので、props の disabled にも追従する
  const submitDisabled = computed(() => disabled || !isValidEstimate(Number(custom.value)))
  const myValue = room.me.value
  const isCustom = myValue > 0 && !CARD_OPTIONS.some((c) => c.value === myValue)

  const submitCustom = (e: Event) => {
    e.preventDefault()
    const value = Number(custom.value)
    if (!isValidEstimate(value)) return
    onSelect(value)
    custom.value = ''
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
            onInput={(e: Event) => (custom.value = inputValue(e))}
          />
          <button type="submit" class="btn btn-sm btn-primary" disabled={submitDisabled}>
            出す
          </button>
        </form>
      </div>
    </section>
  )
}

function Toasts({ store }: { store: RoomStore }) {
  return (
    <div class="toast-region">
      {store.toasts.value.map((t) => (
        <div class={`toast toast-${t.type}`} role="status">
          {t.message}
        </div>
      ))}
    </div>
  )
}

function App({ store }: { store: RoomStore }) {
  if (store.lost.value) {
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

  // room は .value で読むので、ポーリングで状態が変わったときだけ再描画される
  const room = store.room.value
  const finalized = store.finalized.value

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
          <input
            class="input"
            value={store.shareUrl}
            readonly
            aria-label="共有URL"
            onFocus={(e: Event) => (e.target as HTMLInputElement).select()}
          />
          <button type="button" class="btn btn-primary" onClick={store.copyUrl}>
            URLをコピー
          </button>
        </div>
      </div>

      <div class="room-grid">
        <div class="room-main">
          <section class={`felt ${room.session.isRevealed ? 'is-revealed' : ''}`}>
            <div class="felt-center">
              <TimerBadge store={store} />
              <p class="felt-message">{store.tableMessage}</p>
              {room.me.canControl && !finalized && (
                <button type="button" class="btn btn-light" onClick={store.toggleReveal}>
                  {room.session.isRevealed ? 'カードを伏せる' : 'カードを公開'}
                </button>
              )}
            </div>
            <ul class="seats">
              {room.participants.map((p: RoomParticipant) => (
                <Seat p={p} revealed={room.session.isRevealed} canKick={room.me.canControl} onKick={store.kick} />
              ))}
            </ul>
          </section>
          <Hand room={room} onSelect={store.selectCard} />
        </div>

        <aside class="room-side stack">
          <Results room={room} />
          {room.me.canControl && <Controls room={room} store={store} />}
        </aside>
      </div>

      <Toasts store={store} />
    </div>
  )
}

// ------------------------------------------------------------------ mount

const root = document.getElementById('room-root')
const dataEl = document.getElementById('room-data')
if (root && dataEl?.textContent) {
  const initial = JSON.parse(dataEl.textContent) as RoomState
  const store = createRoomStore(initial, root.dataset.shareUrl ?? location.href)
  root.textContent = ''
  render(<App store={store} />, root)
  store.start()
}
