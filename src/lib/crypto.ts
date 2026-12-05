import bcrypt from 'bcryptjs'

const encoder = new TextEncoder()

export function base64urlEncode(bytes: Uint8Array): string {
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function base64urlDecode(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/')
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/** 暗号学的に安全なランダムトークン（base64url） */
export function randomToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength)
  crypto.getRandomValues(bytes)
  return base64urlEncode(bytes)
}

/** レコードID（22文字） */
export function newId(): string {
  return randomToken(16)
}

/** 共有URL用トークン（16文字） */
export function newShareToken(): string {
  return randomToken(12)
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(input))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

// Workers の PBKDF2 は最大 100,000 回まで
const PBKDF2_ITERATIONS = 100_000
const PBKDF2_PREFIX = 'pbkdf2-sha256'

async function pbkdf2(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    key,
    256,
  )
  return new Uint8Array(bits)
}

/** パスワードをハッシュ化（PBKDF2-SHA256） */
export async function hashPassword(password: string): Promise<string> {
  const salt = new Uint8Array(16)
  crypto.getRandomValues(salt)
  const hash = await pbkdf2(password, salt, PBKDF2_ITERATIONS)
  return `${PBKDF2_PREFIX}$${PBKDF2_ITERATIONS}$${base64urlEncode(salt)}$${base64urlEncode(hash)}`
}

/**
 * パスワードを検証する。
 * 旧Next.js版（bcrypt）から移行したハッシュも検証でき、その場合は needsRehash=true を返す。
 */
export async function verifyPassword(
  password: string,
  stored: string,
): Promise<{ ok: boolean; needsRehash: boolean }> {
  if (stored.startsWith(`${PBKDF2_PREFIX}$`)) {
    const [, iterStr, saltStr, hashStr] = stored.split('$')
    const iterations = Number(iterStr)
    if (!Number.isInteger(iterations) || !saltStr || !hashStr) return { ok: false, needsRehash: false }
    const expected = base64urlDecode(hashStr)
    const actual = await pbkdf2(password, base64urlDecode(saltStr), iterations)
    const ok = timingSafeEqual(actual, expected)
    return { ok, needsRehash: ok && iterations !== PBKDF2_ITERATIONS }
  }
  if (/^\$2[aby]\$/.test(stored)) {
    const ok = await bcrypt.compare(password, stored)
    return { ok, needsRehash: ok }
  }
  return { ok: false, needsRehash: false }
}
