import { describe, expect, it, vi } from 'vitest'
import { createInitialState } from '../game/game.js'
import { calculateResult, createRound } from '../game/game.js'
import scenarios from '../data/scenarios.json'
import {
  createInitialUserGameData,
  loadOrCreateUserGameData,
  reloadUserGameData,
  saveUserGameData,
} from './userGameDataRepository.js'

const user = { id: 'auth-user-a', user_metadata: { display_name: 'Тестовый игрок' } }

function makeRow(id = user.id, name = 'Тестовый игрок', state = createInitialState({ id, name }), revision = 0) {
  return {
    user_id: id,
    display_name: name,
    state_version: 1,
    revision,
    game_state: state,
    created_at: '2026-12-05T00:00:00.000Z',
    updated_at: '2026-12-05T00:00:00.000Z',
  }
}

function makeClient({ row = null, selectError = null, insertError = null } = {}) {
  let stored = row
  const calls = { selectedIds: [], inserted: [], rpc: [], updated: [] }
  const client = {
    from: vi.fn((table) => {
      expect(table).toBe('user_game_data')
      const builder = {
        select: vi.fn(() => builder),
        eq: vi.fn((column, value) => {
          expect(column).toBe('user_id')
          calls.selectedIds.push(value)
          return builder
        }),
        maybeSingle: vi.fn(async () => ({ data: stored, error: selectError })),
        insert: vi.fn((payload) => {
          calls.inserted.push(payload)
          const insertion = {
            select: vi.fn(() => insertion),
            single: vi.fn(async () => {
              if (insertError) return { data: null, error: insertError }
              stored = { ...payload, revision: 0, created_at: null, updated_at: null }
              return { data: stored, error: null }
            }),
          }
          return insertion
        }),
        update: vi.fn((payload) => { calls.updated.push(payload); return builder }),
      }
      return builder
    }),
    rpc: vi.fn(async (name, args) => {
      calls.rpc.push({ name, args })
      return { data: [{ saved: true, revision: 8, updated_at: '2026-12-05T01:00:00.000Z' }], error: null }
    }),
  }
  return { client, calls, setRow: (next) => { stored = next } }
}

describe('Supabase user game data repository', () => {
  it('creates a revision-zero initial row only after a name is available', async () => {
    const { client, calls } = makeClient()
    const result = await loadOrCreateUserGameData(client, user)

    expect(result.kind).toBe('ready')
    expect(result.record.revision).toBe(0)
    expect(result.record.display_name).toBe('Тестовый игрок')
    expect(result.record.game_state).toEqual({
      ...createInitialState({ id: user.id, name: 'Тестовый игрок' }),
      mistakeTraining: { activeSession: null, lastActionByScenario: {}, lastSessionSummary: null },
    })
    expect(calls.inserted).toHaveLength(1)
    expect(calls.inserted[0]).toMatchObject({
      user_id: user.id,
      display_name: 'Тестовый игрок',
      state_version: 1,
      game_state: expect.objectContaining({ activeSession: null, completedRounds: [], lastRound: null, mistakeTraining: expect.any(Object) }),
    })
  })

  it('asks for a display name instead of creating blank progress when metadata is missing', async () => {
    const { client, calls } = makeClient()
    const result = await loadOrCreateUserGameData(client, { id: user.id, user_metadata: {} })
    expect(result).toEqual({ kind: 'needs-display-name' })
    expect(calls.inserted).toHaveLength(0)
  })

  it('loads the current user row and never inserts or updates it during initial load', async () => {
    const row = makeRow()
    const { client, calls } = makeClient({ row })
    const result = await loadOrCreateUserGameData(client, user)
    expect(result.record.user_id).toBe(user.id)
    expect(calls.selectedIds).toEqual([user.id])
    expect(calls.inserted).toHaveLength(0)
    expect(calls.updated).toHaveLength(0)
  })

  it('uses the existing row if two tabs race to create the account state', async () => {
    const winner = makeRow(user.id, 'Already saved')
    const { client, calls, setRow } = makeClient({ insertError: { code: '23505', message: 'duplicate' } })
    setRow(winner)
    const result = await createInitialUserGameData(client, user, 'New name')
    expect(result.display_name).toBe('Already saved')
    expect(calls.inserted).toHaveLength(0)
  })

  it('rejects malformed or another-user records without repairing them', async () => {
    const broken = makeRow(user.id, 'Тестовый игрок', { activeSession: null, completedRounds: {}, lastRound: null, mistakeTraining: {} })
    const { client, calls } = makeClient({ row: broken })
    await expect(loadOrCreateUserGameData(client, user)).rejects.toThrow(/обязательные поля|проверку структуры/)
    expect(calls.inserted).toHaveLength(0)

    const foreign = makeClient({ row: makeRow('auth-user-b') })
    await expect(loadOrCreateUserGameData(foreign.client, user)).rejects.toThrow(/владельца/)
    expect(foreign.calls.inserted).toHaveLength(0)
  })

  it('passes the expected revision to the RPC and returns the acknowledged revision', async () => {
    const record = makeRow(user.id, 'Тестовый игрок', createInitialState({ id: user.id, name: 'Тестовый игрок' }), 7)
    const { client, calls } = makeClient({ row: record })
    const result = await saveUserGameData(client, user, record, record.game_state)

    expect(calls.rpc).toEqual([{
      name: 'save_user_game_data',
      args: {
        p_expected_revision: 7,
        p_display_name: 'Тестовый игрок',
        p_state_version: 1,
        p_game_state: record.game_state,
      },
    }])
    expect(result).toMatchObject({ saved: true, record: { revision: 8 } })
    expect(calls.updated).toHaveLength(0)
  })

  it('round-trips completed history and mistake-training outcomes through the same revision-checked RPC', async () => {
    const record = makeRow()
    const round = createRound(record.game_state, scenarios)
    const checkedItems = round.items.map((item) => {
      const scenario = scenarios.find((entry) => entry.id === item.scenarioId)
      const answerId = scenario.options.find((option) => option.correct).id
      const withAnswer = { ...item, answerId }
      return { ...withAnswer, checked: true, result: calculateResult(scenario, withAnswer) }
    })
    const completedRound = {
      ...round,
      index: checkedItems.length - 1,
      items: checkedItems,
      completedAt: '2026-12-05T02:00:00.000Z',
      score: checkedItems.reduce((sum, item) => sum + item.result.points, 0),
    }
    const scenarioId = checkedItems[0].scenarioId
    const gameState = {
      ...record.game_state,
      completedRounds: [completedRound],
      lastRound: completedRound,
      mistakeTraining: {
        activeSession: null,
        lastActionByScenario: { [scenarioId]: { actionCorrect: true } },
        lastSessionSummary: {
          completedAt: '2026-12-05T02:05:00.000Z',
          correctedScenarioIds: [scenarioId],
          remainingScenarioIds: [],
        },
      },
    }
    const { client, calls } = makeClient({ row: record })

    const result = await saveUserGameData(client, user, record, gameState)

    expect(result.saved).toBe(true)
    expect(calls.rpc[0].args.p_game_state).toEqual(gameState)
    expect(calls.updated).toHaveLength(0)
  })

  it('preserves the server conflict result and propagates network errors for retry handling', async () => {
    const record = makeRow()
    const { client } = makeClient({ row: record })
    client.rpc.mockResolvedValueOnce({ data: [{ saved: false, revision: null }], error: null })
    await expect(saveUserGameData(client, user, record, record.game_state)).resolves.toEqual({ saved: false, record: null })
    client.rpc.mockResolvedValueOnce({ data: null, error: new TypeError('Load failed') })
    await expect(saveUserGameData(client, user, record, record.game_state)).rejects.toThrow('Load failed')
  })

  it('reloads only the authenticated user row and does not synthesize a replacement', async () => {
    const { client, calls } = makeClient()
    await expect(reloadUserGameData(client, user)).rejects.toThrow(/не найдено/)
    expect(calls.selectedIds).toEqual([user.id])
    expect(calls.inserted).toHaveLength(0)
  })
})
