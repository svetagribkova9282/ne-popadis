import { describe, expect, it, vi } from 'vitest'
import {
  consumeEarlyRecoverySession,
  createClientWithRecoveryObserver,
  createRetryableClientLoader,
  isSupabaseSecretKey,
} from './supabaseClient.js'

describe('Supabase browser key guard', () => {
  it('rejects new secret and service-role key formats', () => {
    expect(isSupabaseSecretKey('sb_secret_example')).toBe(true)
    expect(isSupabaseSecretKey('service_role_example')).toBe(true)
  })

  it('rejects a legacy JWT whose payload role is service_role', () => {
    const payload = btoa(JSON.stringify({ role: 'service_role' })).replace(/=/g, '')
    expect(isSupabaseSecretKey(`header.${payload}.signature`)).toBe(true)
  })

  it('allows publishable keys and does not treat an unparseable token as privileged', () => {
    expect(isSupabaseSecretKey('sb_publishable_example')).toBe(false)
    expect(isSupabaseSecretKey('header.not-json.signature')).toBe(false)
  })

  it('retries loading the SDK after a transient module/network failure', async () => {
    const client = { auth: {} }
    const loadClient = vi.fn()
      .mockRejectedValueOnce(new TypeError('Load failed'))
      .mockResolvedValueOnce(client)
    const load = createRetryableClientLoader(loadClient)

    await expect(load()).rejects.toThrow('Load failed')
    await expect(load()).resolves.toBe(client)
    expect(loadClient).toHaveBeenCalledTimes(2)
  })
})

describe('early Supabase recovery event observation', () => {
  it('subscribes synchronously after client creation and buffers only recovery sessions', () => {
    const listeners = new Set()
    const client = {
      auth: {
        onAuthStateChange: vi.fn((listener) => {
          listeners.add(listener)
          return { data: { subscription: { unsubscribe: vi.fn() } } }
        }),
      },
    }
    const createClient = vi.fn(() => client)

    expect(createClientWithRecoveryObserver(createClient, 'project-url', 'publishable-key')).toBe(client)
    expect(createClient).toHaveBeenCalledOnce()
    expect(client.auth.onAuthStateChange).toHaveBeenCalledOnce()

    for (const listener of listeners) listener('INITIAL_SESSION', null)
    expect(consumeEarlyRecoverySession(client)).toBeNull()

    const recoverySession = { user: { id: 'user-id' } }
    for (const listener of listeners) listener('PASSWORD_RECOVERY', recoverySession)
    expect(consumeEarlyRecoverySession(client)).toBe(recoverySession)
    expect(consumeEarlyRecoverySession(client)).toBeNull()
  })
})
