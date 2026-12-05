import { describe, expect, it, vi } from 'vitest'
import { createRetryableClientLoader, isSupabaseSecretKey } from './supabaseClient.js'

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
