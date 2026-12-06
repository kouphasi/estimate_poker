import { describe, expect, it } from 'vitest'
import { newShareToken } from '../src/lib/crypto'

describe('tokens', () => {
  it('共有トークンは16文字の base64url', () => {
    const token = newShareToken()
    expect(token).toMatch(/^[A-Za-z0-9_-]{16}$/)
  })
})
