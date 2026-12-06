import { describe, expect, it } from 'vitest'
import {
  cleanRecoveryCallbackUrl,
  createRecoveryRedirectUrl,
  getRecoveryLinkError,
  inspectRecoveryCallback,
} from './recovery.js'

describe('password recovery URLs', () => {
  it('marks the GitHub Pages base path as a recovery redirect', () => {
    expect(createRecoveryRedirectUrl('https://svetagribkova9282.github.io/ne-popadis/'))
      .toBe('https://svetagribkova9282.github.io/ne-popadis/?auth=recovery')
  })

  it('marks the local Vite base path as a recovery redirect', () => {
    expect(createRecoveryRedirectUrl('http://localhost:5173/ne-popadis/'))
      .toBe('http://localhost:5173/ne-popadis/?auth=recovery')
  })

  it('recognizes an implicit recovery callback without exposing token values', () => {
    expect(inspectRecoveryCallback('https://example.test/ne-popadis/?auth=recovery#access_token=redacted&type=recovery'))
      .toEqual({ isRecoveryIntent: true, hasCallbackPayload: true, hasError: false, errorCode: '' })
  })

  it('does not treat a recovery type label alone as proof of a token', () => {
    expect(inspectRecoveryCallback('https://example.test/ne-popadis/?type=recovery'))
      .toEqual({ isRecoveryIntent: true, hasCallbackPayload: false, hasError: false, errorCode: '' })
  })

  it('recognizes a PKCE code callback when the recovery marker is present', () => {
    expect(inspectRecoveryCallback('https://example.test/ne-popadis/?auth=recovery&code=redacted'))
      .toEqual({ isRecoveryIntent: true, hasCallbackPayload: true, hasError: false, errorCode: '' })
  })

  it('recognizes expired-link errors but returns only a generic safe explanation', () => {
    const callback = inspectRecoveryCallback('https://example.test/ne-popadis/?auth=recovery&error=access_denied&error_code=otp_expired&error_description=redacted')
    expect(callback).toMatchObject({ isRecoveryIntent: true, hasError: true, errorCode: 'otp_expired' })
    expect(getRecoveryLinkError(callback.errorCode)).toMatch(/устарела/)
    expect(getRecoveryLinkError(callback.errorCode)).not.toContain('redacted')
  })

  it('removes callback credentials and recovery markers while preserving the Pages path', () => {
    expect(cleanRecoveryCallbackUrl('https://example.test/ne-popadis/?auth=recovery&code=redacted&keep=yes#access_token=redacted&type=recovery'))
      .toBe('/ne-popadis/?keep=yes')
  })
})
