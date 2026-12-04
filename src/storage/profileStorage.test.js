// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { createInitialState } from '../game/game.js'
import { profileStateKey, readProfileState } from './profileStorage.js'

const profile = { id: 'regression-profile', name: 'Регрессионный профиль' }

beforeEach(() => localStorage.clear())

describe('profile storage schema validation', () => {
  it('reads the current initial profile state', () => {
    localStorage.setItem(profileStateKey(profile.id), JSON.stringify(createInitialState(profile)))
    expect(readProfileState(profile)).toEqual({
      ...createInitialState(profile),
      mistakeTraining: { ...createInitialState(profile).mistakeTraining, lastActionByScenario: {} },
    })
  })

  it.each([
    '{broken-json',
    JSON.stringify({ ...createInitialState(profile), activeSession: { items: null } }),
    JSON.stringify({ ...createInitialState(profile), completedRounds: {} }),
  ])('rejects invalid saved state without overwriting it', (raw) => {
    localStorage.setItem(profileStateKey(profile.id), raw)
    expect(() => readProfileState(profile)).toThrow(/Данные не изменены/)
    expect(localStorage.getItem(profileStateKey(profile.id))).toBe(raw)
  })

  it('uses the initial state when no profile state exists', () => {
    expect(readProfileState(profile)).toEqual(createInitialState(profile))
    expect(localStorage.getItem(profileStateKey(profile.id))).toBeNull()
  })
})
