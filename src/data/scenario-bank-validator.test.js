import { describe, expect, it } from 'vitest'
import scenarios from './scenarios.json'
import { validateScenarioBank } from './scenario-bank-validator.js'

const cloneBank = () => structuredClone(scenarios)

describe('validateScenarioBank', () => {
  it('accepts all current scenarios and their gameplay result contracts', () => {
    expect(validateScenarioBank(scenarios)).toEqual([])
  })

  it('reports invalid root and bank size', () => {
    expect(validateScenarioBank(null)).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: '(root)' }),
    ]))
    const errors = validateScenarioBank(scenarios.slice(1))
    expect(errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: '(count)' }),
    ]))
  })

  it('reports duplicate or empty scenario IDs and category distribution errors', () => {
    const bank = cloneBank()
    bank[1].id = bank[0].id
    bank[1].category = 'Неизвестная категория'
    const errors = validateScenarioBank(bank)
    expect(errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ scenarioId: bank[0].id, field: 'id' }),
      expect.objectContaining({ scenarioId: bank[0].id, field: 'category' }),
      expect.objectContaining({ field: expect.stringMatching(/^categories\./) }),
    ]))
  })

  it('reports incomplete communication, invalid segment IDs and references', () => {
    const bank = cloneBank()
    const scenario = bank[0]
    scenario.messages[0].segments[0].text = '  '
    scenario.messages[0].segments[1] = { ...scenario.messages[0].segments[1], id: scenario.messages[0].segments[0].id }
    scenario.library.warningSegmentIds[0] = 'missing-segment'
    const errors = validateScenarioBank(bank)
    expect(errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ scenarioId: scenario.id, field: expect.stringMatching(/segments\[0\]\.text/) }),
      expect.objectContaining({ scenarioId: scenario.id, field: expect.stringMatching(/segments\[1\]\.id/) }),
      expect.objectContaining({ scenarioId: scenario.id, field: 'library.warningSegmentIds[0]' }),
    ]))
  })

  it('reports duplicated action IDs and a missing or ambiguous correct option', () => {
    const bank = cloneBank()
    const scenario = bank[0]
    scenario.options[1].id = scenario.options[0].id
    scenario.options[0].correct = true
    scenario.options[1].correct = true
    const errors = validateScenarioBank(bank)
    expect(errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ scenarioId: scenario.id, field: 'options[1].id' }),
      expect.objectContaining({ scenarioId: scenario.id, field: 'options.correct' }),
    ]))
  })

  it('reports malformed source metadata without claiming source authenticity', () => {
    const bank = cloneBank()
    const scenario = bank[0]
    scenario.sourceUrl = 'javascript:alert(1)'
    scenario.sourceCheckedAt = 'not-a-date'
    scenario.supportingSources = [{ title: 'Источник', url: '/relative' }]
    const errors = validateScenarioBank(bank)
    expect(errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ scenarioId: scenario.id, field: 'sourceUrl' }),
      expect.objectContaining({ scenarioId: scenario.id, field: 'sourceCheckedAt' }),
      expect.objectContaining({ scenarioId: scenario.id, field: 'supportingSources[0].url' }),
    ]))
  })

  it('reports broken presentation links and unusable malformed nested entries without throwing', () => {
    const bank = cloneBank()
    const scenario = bank[0]
    scenario.presentation.stages[0].messageIds = ['missing-message']
    scenario.messages[1] = null
    expect(() => validateScenarioBank(bank)).not.toThrow()
    const errors = validateScenarioBank(bank)
    expect(errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ scenarioId: scenario.id, field: 'presentation.stages[0].messageIds[0]' }),
      expect.objectContaining({ scenarioId: scenario.id, field: 'messages[1]' }),
    ]))
  })
})
