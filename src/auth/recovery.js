export const PASSWORD_RECOVERY_STORAGE_KEY = 'nepopadis.auth.password-recovery.v1'

const AUTH_CALLBACK_PARAMS = [
  'access_token',
  'refresh_token',
  'token',
  'token_hash',
  'type',
  'error',
  'error_code',
  'error_description',
  'code',
  'auth',
]

function paramsFromHash(hash) {
  return new URLSearchParams(String(hash ?? '').replace(/^#/, ''))
}

export function inspectRecoveryCallback(href) {
  const url = new URL(href)
  const hash = paramsFromHash(url.hash)
  const query = url.searchParams
  const type = hash.get('type') || query.get('type') || ''
  const errorCode = hash.get('error_code') || query.get('error_code') || ''
  const hasError = Boolean(errorCode || hash.get('error') || query.get('error'))
  const isRecoveryIntent = query.get('auth') === 'recovery' || type === 'recovery'
  const hasCallbackPayload = query.has('code')
    || query.has('token_hash')
    || query.has('access_token')
    || hash.has('access_token')
    || hash.has('token_hash')
    || hash.has('token')

  return { isRecoveryIntent, hasCallbackPayload, hasError, errorCode }
}

export function createRecoveryRedirectUrl(href) {
  const url = new URL(href)
  url.searchParams.set('auth', 'recovery')
  url.hash = ''
  return url.toString()
}

export function cleanRecoveryCallbackUrl(href) {
  const url = new URL(href)
  for (const key of AUTH_CALLBACK_PARAMS) {
    url.searchParams.delete(key)
  }
  url.hash = ''
  return `${url.pathname}${url.search}`
}

export function readRecoveryMarker(storage = globalThis.sessionStorage) {
  try {
    const value = storage?.getItem(PASSWORD_RECOVERY_STORAGE_KEY)
    return value === 'ready' || value === 'complete' ? value : null
  } catch {
    return null
  }
}

export function writeRecoveryMarker(value, storage = globalThis.sessionStorage) {
  if (value !== 'ready' && value !== 'complete') return
  try {
    storage?.setItem(PASSWORD_RECOVERY_STORAGE_KEY, value)
  } catch {
    // The URL callback still establishes the current recovery screen if storage is unavailable.
  }
}

export function clearRecoveryMarker(storage = globalThis.sessionStorage) {
  try {
    storage?.removeItem(PASSWORD_RECOVERY_STORAGE_KEY)
  } catch {
    // Storage can be disabled by browser policy; clearing it is best effort.
  }
}

export function getRecoveryLinkError(errorCode = '') {
  if (/otp_expired|access_denied|invalid_grant|bad_code_verifier|code_verifier/i.test(errorCode)) {
    return 'Ссылка для восстановления устарела или уже использована. Запросите новое письмо и откройте ссылку из него.'
  }
  return 'Не удалось подтвердить ссылку для восстановления. Запросите новое письмо и откройте ссылку из него.'
}
