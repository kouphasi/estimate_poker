// 見積もりに関する純粋なロジック。サーバーとクライアント（ブラウザ）の両方から使う。

export type CardOption = { label: string; value: number; hint: string }

/** 1日 = 8時間 換算 */
export const CARD_OPTIONS: CardOption[] = [
  { label: '1h', value: 1 / 8, hint: '1時間' },
  { label: '2h', value: 2 / 8, hint: '2時間' },
  { label: '4h', value: 4 / 8, hint: '半日' },
  { label: '6h', value: 6 / 8, hint: '6時間' },
  { label: '1d', value: 1, hint: '1日' },
  { label: '1.5d', value: 1.5, hint: '1.5日' },
  { label: '2d', value: 2, hint: '2日' },
  { label: '3d', value: 3, hint: '3日' },
]

/** 自由入力できる見積もりの上限（日） */
export const MAX_CUSTOM_ESTIMATE = 30
/** 確定工数の上限（日） */
export const MAX_FINAL_ESTIMATE = 300

export function isValidEstimate(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= MAX_CUSTOM_ESTIMATE
}

export function isValidFinalEstimate(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= MAX_FINAL_ESTIMATE
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

/** 日数を表示用文字列に（カードと一致すればカードのラベル） */
export function formatEstimate(value: number): string {
  const card = CARD_OPTIONS.find((c) => c.value === value)
  if (card) return card.label
  return `${round2(value)}d`
}

/** 日数を「x.xx日」表記に */
export function formatDays(value: number): string {
  return `${round2(value)}日`
}

export type EstimateStats = {
  count: number
  average: number
  median: number
  min: number
  max: number
  /** 全員が同じ値 */
  consensus: boolean
  /** 値ごとの票数（昇順） */
  distribution: { value: number; count: number }[]
}

/** 提出済み（正の値）の見積もりから統計を計算。提出がなければ null */
export function calculateStats(values: number[]): EstimateStats | null {
  const valid = values.filter((v) => v > 0).sort((a, b) => a - b)
  if (valid.length === 0) return null

  const sum = valid.reduce((acc, v) => acc + v, 0)
  const mid = Math.floor(valid.length / 2)
  const median = valid.length % 2 === 0 ? (valid[mid - 1] + valid[mid]) / 2 : valid[mid]

  const counts = new Map<number, number>()
  for (const v of valid) counts.set(v, (counts.get(v) ?? 0) + 1)

  return {
    count: valid.length,
    average: sum / valid.length,
    median,
    min: valid[0],
    max: valid[valid.length - 1],
    consensus: counts.size === 1 && valid.length > 1,
    distribution: [...counts.entries()].map(([value, count]) => ({ value, count })),
  }
}
