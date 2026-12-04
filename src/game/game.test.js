import { describe, expect, it } from 'vitest'
import scenarios from '../data/scenarios.json'
import { isScenarioReady } from '../data/scenario-schema.js'
import { CATEGORY_ORDER, calculateResult, createInitialState, createRound } from './game.js'

describe('обычная игровая логика', () => {
  it('создаёт раунд из пяти готовых сценариев — по одному на каждую категорию', () => {
    const state = createInitialState()

    const round = createRound(state, scenarios)

    expect(round).not.toBeNull()
    expect(round.items).toHaveLength(5)

    const selected = round.items.map((item) => scenarios.find((scenario) => scenario.id === item.scenarioId))
    const selectedIds = selected.map((scenario) => scenario.id)
    const selectedCategories = selected.map((scenario) => scenario.category)

    expect(new Set(selectedIds).size).toBe(5)
    expect(new Set(selectedCategories).size).toBe(5)
    expect(selectedCategories).toEqual(CATEGORY_ORDER)
    expect(selected.every(isScenarioReady)).toBe(true)
  })

  it('возвращает null, если в банке нет готового сценария обязательной категории', () => {
    const missingCategory = CATEGORY_ORDER[0]
    const filteredScenarios = scenarios.filter((scenario) => scenario.category !== missingCategory)

    const round = createRound(createInitialState(), filteredScenarios)

    expect(round).toBeNull()
  })

  it('начисляет 20 очков за правильное действие и распределяет найденные, пропущенные и лишние отметки', () => {
    const scenario = scenarios.find((item) => item.id === 'bank-safe-account')
    const entry = {
      answerId: 'hangup-call-bank',
      selectedSegmentIds: ['bank-1', 'bank-2'],
    }

    const result = calculateResult(scenario, entry)

    expect(result.actionCorrect).toBe(true)
    expect(result.points).toBe(20)
    expect(result.actionError).toBe(false)
    expect(result.found).toEqual(['bank-2'])
    expect(result.missed).toEqual(['bank-3', 'bank-4'])
    expect(result.incorrect).toEqual(['bank-1'])
  })

  it('начисляет 0 очков за неправильное действие и отмечает пропущенные и ошибочные фрагменты', () => {
    const scenario = scenarios.find((item) => item.id === 'bank-safe-account')
    const entry = {
      answerId: 'transfer',
      selectedSegmentIds: ['bank-1'],
    }

    const result = calculateResult(scenario, entry)

    expect(result.actionCorrect).toBe(false)
    expect(result.points).toBe(0)
    expect(result.actionError).toBe(true)
    expect(result.found).toEqual([])
    expect(result.missed).toEqual(['bank-2', 'bank-3', 'bank-4'])
    expect(result.incorrect).toEqual(['bank-1'])
  })
})
