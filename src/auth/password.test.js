import { describe, expect, it, vi } from 'vitest'
import { createPasswordRecord, verifyPassword } from './password.js'

describe('password iteration validation', () => {
  it.each([0, -1, '210000', 1_000_001, Number.POSITIVE_INFINITY])('rejects invalid iterations: %s before Web Crypto', async (passwordIterations) => {
    const deriveBits = vi.spyOn(crypto.subtle, 'deriveBits')
    await expect(verifyPassword('x', { passwordSalt: 'c2FsdA==', passwordHash: 'aGFzaA==', passwordIterations })).resolves.toBe(false)
    expect(deriveBits).not.toHaveBeenCalled()
    deriveBits.mockRestore()
  })

  it('continues to verify existing profiles with 210000 iterations', async () => {
    const record = await createPasswordRecord('existing-profile-password')
    await expect(verifyPassword('existing-profile-password', record)).resolves.toBe(true)
    await expect(verifyPassword('wrong-password', record)).resolves.toBe(false)
  })
})
