import { describe, expect, it } from 'vitest'
import { calculateStats, formatDays, formatEstimate, isValidEstimate, isValidFinalEstimate } from '../src/lib/estimate'
import { safeRedirectPath, validateEmail, validateNickname, validatePassword } from '../src/lib/validation'

describe('calculateStats', () => {
  it('提出がなければ null', () => {
    expect(calculateStats([])).toBeNull()
    expect(calculateStats([0, 0])).toBeNull()
  })

  it('未提出(0)を除外して平均・中央値・最小・最大を計算する', () => {
    const stats = calculateStats([0, 1, 3, 2, 2])!
    expect(stats.count).toBe(4)
    expect(stats.average).toBe(2)
    expect(stats.median).toBe(2)
    expect(stats.min).toBe(1)
    expect(stats.max).toBe(3)
    expect(stats.consensus).toBe(false)
    expect(stats.distribution).toEqual([
      { value: 1, count: 1 },
      { value: 2, count: 2 },
      { value: 3, count: 1 },
    ])
  })

  it('奇数件の中央値', () => {
    expect(calculateStats([5, 1, 3])!.median).toBe(3)
  })

  it('全員一致を検出（1人だけなら一致扱いしない）', () => {
    expect(calculateStats([2, 2, 2])!.consensus).toBe(true)
    expect(calculateStats([2])!.consensus).toBe(false)
  })
})

describe('format', () => {
  it('カードと一致する値はラベル表示', () => {
    expect(formatEstimate(0.125)).toBe('1h')
    expect(formatEstimate(1.5)).toBe('1.5d')
    expect(formatEstimate(2.333)).toBe('2.33d')
    expect(formatDays(0.125)).toBe('0.13日')
  })
})

describe('validation', () => {
  it('見積もり値の範囲', () => {
    expect(isValidEstimate(0.5)).toBe(true)
    expect(isValidEstimate(30)).toBe(true)
    expect(isValidEstimate(0)).toBe(false)
    expect(isValidEstimate(31)).toBe(false)
    expect(isValidEstimate(Number.NaN)).toBe(false)
    expect(isValidEstimate('1')).toBe(false)
    expect(isValidFinalEstimate(300)).toBe(true)
    expect(isValidFinalEstimate(301)).toBe(false)
  })

  it('ニックネーム・メール・パスワード', () => {
    expect(validateNickname('  たなか ')).toEqual({ ok: true, value: 'たなか' })
    expect(validateNickname('').ok).toBe(false)
    expect(validateNickname('a'.repeat(51)).ok).toBe(false)
    expect(validateEmail('Foo@Example.com')).toEqual({ ok: true, value: 'foo@example.com' })
    expect(validateEmail('foo').ok).toBe(false)
    expect(validatePassword('short').ok).toBe(false)
    expect(validatePassword('longenough').ok).toBe(true)
  })

  it('オープンリダイレクトを防ぐ', () => {
    expect(safeRedirectPath('/estimate/abc')).toBe('/estimate/abc')
    expect(safeRedirectPath('//evil.example')).toBe('/mypage')
    expect(safeRedirectPath('/\\evil.example')).toBe('/mypage')
    expect(safeRedirectPath('https://evil.example')).toBe('/mypage')
    expect(safeRedirectPath(undefined)).toBe('/mypage')
  })
})
