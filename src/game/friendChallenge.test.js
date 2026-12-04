import { describe, expect, it } from 'vitest'
import scenarios from '../data/scenarios.json'
import { createFriendChallengeUrl, readFriendChallenge, validateFriendScenarioIds } from './friendChallenge.js'

const ids = scenarios.slice(0, 5).map((scenario) => scenario.id)

describe('friend challenge links', () => {
  it('creates a compact URL containing only five scenario IDs', () => {
    const url = createFriendChallengeUrl(ids, scenarios, 'https://example.test', '/ne-popadis/')
    expect(readFriendChallenge(new URL(url).search, scenarios)).toEqual({ kind: 'valid', ids })
    expect(url.length).toBeLessThan(1800)
  })

  it.each([ids.slice(0, 4), [...ids, ids[0]], [ids[0], ids[0], ...ids.slice(2)], [...ids.slice(0, 4), 'unknown'], [...ids.slice(0, 4), '<bad>']])('rejects invalid ID sets', (value) => {
    expect(validateFriendScenarioIds(value, scenarios)).toBeNull()
  })

  it('rejects a malformed query string', () => {
    expect(readFriendChallenge('?friend=one%2Ctwo', scenarios)).toEqual({ kind: 'invalid' })
  })
})
