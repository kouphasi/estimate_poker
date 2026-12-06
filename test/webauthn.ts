// テスト用のソフトウェア認証器（ES256 / attestation: none）
import { encodeCBOR, type CBORType } from '@levischuck/tiny-cbor'
import { base64urlDecode, base64urlEncode } from '../src/lib/crypto'

const encoder = new TextEncoder()

async function sha256(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', data))
}

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let offset = 0
  for (const p of parts) {
    out.set(p, offset)
    offset += p.length
  }
  return out
}

function uint32(n: number): Uint8Array {
  return new Uint8Array([(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff])
}

/** WebCrypto の ECDSA 署名（r||s）を DER に変換する */
function rawToDer(raw: Uint8Array): Uint8Array {
  const int = (bytes: Uint8Array) => {
    let i = 0
    while (i < bytes.length - 1 && bytes[i] === 0) i++
    let v = bytes.slice(i)
    if (v[0] & 0x80) v = concat(new Uint8Array([0]), v)
    return concat(new Uint8Array([0x02, v.length]), v)
  }
  const body = concat(int(raw.slice(0, 32)), int(raw.slice(32)))
  return concat(new Uint8Array([0x30, body.length]), body)
}

const FLAG_UP = 0x01
const FLAG_UV = 0x04
const FLAG_AT = 0x40

type Options = { challenge: string; rp?: { id?: string }; rpId?: string; user?: { id: string } }

export class SoftAuthenticator {
  readonly credentialId = crypto.getRandomValues(new Uint8Array(16))
  counter = 0
  private userHandle: string | undefined
  private constructor(private keys: CryptoKeyPair) {}

  static async create(): Promise<SoftAuthenticator> {
    const keys = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair
    return new SoftAuthenticator(keys)
  }

  get id(): string {
    return base64urlEncode(this.credentialId)
  }

  private clientData(type: string, challenge: string, origin: string): Uint8Array<ArrayBuffer> {
    return encoder.encode(JSON.stringify({ type, challenge, origin, crossOrigin: false }))
  }

  /** navigator.credentials.create() 相当。RegistrationResponseJSON を返す */
  async register(options: Options, origin: string) {
    const rpId = options.rp?.id ?? new URL(origin).hostname
    this.userHandle = options.user?.id
    const jwk = await crypto.subtle.exportKey('jwk', this.keys.publicKey)
    const cose = encodeCBOR(
      new Map<number, CBORType>([
        [1, 2], // kty: EC2
        [3, -7], // alg: ES256
        [-1, 1], // crv: P-256
        [-2, base64urlDecode(jwk.x!)],
        [-3, base64urlDecode(jwk.y!)],
      ]),
    )
    const authData = concat(
      await sha256(encoder.encode(rpId)),
      new Uint8Array([FLAG_UP | FLAG_UV | FLAG_AT]),
      uint32(this.counter),
      new Uint8Array(16), // aaguid
      new Uint8Array([0, this.credentialId.length]),
      this.credentialId,
      cose,
    )
    const attestationObject = encodeCBOR(
      new Map<string, CBORType>([
        ['fmt', 'none'],
        ['attStmt', new Map()],
        ['authData', authData],
      ]),
    )
    return {
      id: this.id,
      rawId: this.id,
      type: 'public-key',
      response: {
        clientDataJSON: base64urlEncode(this.clientData('webauthn.create', options.challenge, origin)),
        attestationObject: base64urlEncode(attestationObject),
        transports: ['internal'],
      },
      clientExtensionResults: {},
    }
  }

  /** navigator.credentials.get() 相当。AuthenticationResponseJSON を返す */
  async authenticate(options: Options, origin: string) {
    const rpId = options.rpId ?? new URL(origin).hostname
    this.counter++
    const authData = concat(await sha256(encoder.encode(rpId)), new Uint8Array([FLAG_UP | FLAG_UV]), uint32(this.counter))
    const clientDataJSON = this.clientData('webauthn.get', options.challenge, origin)
    const signed = concat(authData, await sha256(clientDataJSON))
    const raw = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, this.keys.privateKey, signed))
    return {
      id: this.id,
      rawId: this.id,
      type: 'public-key',
      response: {
        clientDataJSON: base64urlEncode(clientDataJSON),
        authenticatorData: base64urlEncode(authData),
        signature: base64urlEncode(rawToDer(raw)),
        userHandle: this.userHandle,
      },
      clientExtensionResults: {},
    }
  }
}
