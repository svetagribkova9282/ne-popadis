const PBKDF2_ITERATIONS = 210_000
export const MIN_PASSWORD_ITERATIONS = 100_000
export const MAX_PASSWORD_ITERATIONS = 1_000_000
const KEY_LENGTH = 256

function toBase64(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
}

function fromBase64(value) {
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0))
}

async function deriveHash(password, salt, iterations = PBKDF2_ITERATIONS) {
  if (!globalThis.crypto?.subtle) {
    throw new Error('В этом браузере недоступна Web Crypto API. Откройте приложение через localhost в актуальном браузере.')
  }
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, key, KEY_LENGTH)
  return toBase64(bits)
}

export async function createPasswordRecord(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  return {
    passwordSalt: toBase64(salt),
    passwordHash: await deriveHash(password, salt),
    passwordIterations: PBKDF2_ITERATIONS,
  }
}

export async function verifyPassword(password, record) {
  const iterations = record?.passwordIterations
  if (!record?.passwordSalt || !record?.passwordHash || !Number.isSafeInteger(iterations)
    || iterations < MIN_PASSWORD_ITERATIONS || iterations > MAX_PASSWORD_ITERATIONS) return false
  let salt
  try { salt = fromBase64(record.passwordSalt) } catch { return false }
  const actual = await deriveHash(password, salt, iterations)
  const expectedBytes = fromBase64(record.passwordHash)
  const actualBytes = fromBase64(actual)
  if (expectedBytes.length !== actualBytes.length) return false
  let difference = 0
  for (let index = 0; index < expectedBytes.length; index += 1) difference |= expectedBytes[index] ^ actualBytes[index]
  return difference === 0
}
