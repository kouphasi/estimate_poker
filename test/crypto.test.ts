import bcrypt from 'bcryptjs'
import { describe, expect, it } from 'vitest'
import { hashPassword, newShareToken, verifyPassword } from '../src/lib/crypto'

describe('password hashing', () => {
  it('PBKDF2 でハッシュ化して検証できる', async () => {
    const hash = await hashPassword('password123')
    expect(hash.startsWith('pbkdf2-sha256$100000$')).toBe(true)
    expect(await verifyPassword('password123', hash)).toEqual({ ok: true, needsRehash: false })
    expect((await verifyPassword('wrong-password', hash)).ok).toBe(false)
  })

  it('同じパスワードでもソルトによりハッシュが変わる', async () => {
    expect(await hashPassword('password123')).not.toBe(await hashPassword('password123'))
  })

  it('旧Next.js版の bcrypt ハッシュも検証でき、再ハッシュを要求する', async () => {
    const legacy = bcrypt.hashSync('password123', 4)
    expect(await verifyPassword('password123', legacy)).toEqual({ ok: true, needsRehash: true })
    expect((await verifyPassword('nope', legacy)).ok).toBe(false)
  })

  it('不正な形式は拒否', async () => {
    expect((await verifyPassword('x', 'garbage')).ok).toBe(false)
  })
})

describe('tokens', () => {
  it('共有トークンは16文字の base64url', () => {
    const token = newShareToken()
    expect(token).toMatch(/^[A-Za-z0-9_-]{16}$/)
  })
})
