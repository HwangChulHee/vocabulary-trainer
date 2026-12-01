import { z } from 'zod'
import { validateBackup, type Backup } from './model'
import type { Flags } from './storage'

export const encryptedPath = 'data/sync.encrypted.json'
const base64 = z.string().regex(/^[A-Za-z0-9_-]+$/)
const envelopeSchema = z.strictObject({ version: z.literal(1), algorithm: z.literal('AES-256-GCM'),
  salt: base64.length(22), iv: base64.length(16), ciphertext: base64.min(22) })
const flagsSchema = z.array(z.strictObject({ id: z.uuid(), suspended: z.boolean().optional(),
  bookmarked: z.boolean().optional(), updatedAt: z.iso.datetime({ precision: 3 }).optional(),
  bookmarkedAt: z.iso.datetime({ precision: 3 }).optional(), suspendedAt: z.iso.datetime({ precision: 3 }).optional() }))
const contentSchema = z.strictObject({ backup: z.unknown(), flags: flagsSchema })
const aad = new TextEncoder().encode('vocabulary-trainer/sync/v1')
export const validateEnvelope = (value: unknown) => envelopeSchema.parse(value)
function encode(bytes: Uint8Array) {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}
function decode(value: string) {
  return Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0))
}
async function deriveKey(password: string, salt: Uint8Array<ArrayBuffer>) {
  if (!password) throw new Error('암호화 비밀번호를 입력하세요.')
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600_000 },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

export async function encryptSync(backup: Backup, flags: Flags[], secret: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const key = await deriveKey(secret, salt)
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const plaintext = new TextEncoder().encode(JSON.stringify({ backup, flags }))
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, key, plaintext)
  return { version: 1, algorithm: 'AES-256-GCM', salt: encode(salt), iv: encode(iv), ciphertext: encode(new Uint8Array(ciphertext)) }
}
export async function decryptSync(value: unknown, secret: string) {
  const envelope = validateEnvelope(value)
  const key = await deriveKey(secret, decode(envelope.salt))
  let plaintext: ArrayBuffer
  try {
    plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: decode(envelope.iv), additionalData: aad },
      key, decode(envelope.ciphertext))
  } catch {
    throw new Error('암호화 비밀번호가 다르거나 암호화 데이터가 손상되었습니다.')
  }
  const parsed = contentSchema.parse(JSON.parse(new TextDecoder().decode(plaintext)))
  const backup = validateBackup(parsed.backup)
  const cards = new Set(backup.cards.map(card => card.id))
  if (new Set(parsed.flags.map(flag => flag.id)).size !== parsed.flags.length ||
      parsed.flags.some(flag => !cards.has(flag.id))) throw new Error('카드 상태 참조 오류')
  return { data: backup, flags: parsed.flags }
}
