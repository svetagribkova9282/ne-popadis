export const SESSION_KEY = 'nepopadis.v1.user.local.state'
export const CATEGORY_ORDER = [
  'Банк и официальные лица',
  'Посылки, покупки, QR',
  'Работа и деньги',
  'Свои люди',
  'Поездки и жилье',
]

import { isScenarioReady } from '../data/scenario-schema.js'
import { createEmptyMistakeTraining } from '../practice/mistakeTraining.js'

export function getUnavailableCategories(scenarios) {
  return CATEGORY_ORDER.filter((category) => !scenarios.some((scenario) => (
    scenario.category === category
    && isScenarioReady(scenario)
  )))
}

export function createInitialState(profile = { id: 'local', name: 'Игрок' }) {
  return {
    profile: { id: profile.id, name: profile.name },
    activeSession: null,
    completedRounds: [],
    lastRound: null,
    mistakeTraining: createEmptyMistakeTraining(),
  }
}

export function createRound(state, scenarios) {
  if (getUnavailableCategories(scenarios).length > 0) return null

  const availableScenarios = scenarios.filter(isScenarioReady)
  const playCounts = new Map()

  const playedRounds = [...state.completedRounds]
  if (state.activeSession) playedRounds.push(state.activeSession)

  for (const round of playedRounds) {
    for (const result of round.items) {
      if (round === state.activeSession && !result.checked) continue
      playCounts.set(result.scenarioId, (playCounts.get(result.scenarioId) ?? 0) + 1)
    }
  }

  const chosen = []

  for (const category of CATEGORY_ORDER) {
    const inCategory = availableScenarios.filter((scenario) => scenario.category === category)
    const minCount = Math.min(...inCategory.map((scenario) => playCounts.get(scenario.id) ?? 0))
    const leastPlayed = inCategory.filter((scenario) => (playCounts.get(scenario.id) ?? 0) === minCount)
    chosen.push(leastPlayed[Math.floor(Math.random() * leastPlayed.length)])
  }

  return {
    id: crypto.randomUUID(),
    startedAt: new Date().toISOString(),
    index: 0,
    score: 0,
    items: chosen.map((scenario) => ({
      scenarioId: scenario.id,
      answerId: null,
      selectedSegmentIds: [],
      ...(scenario.schemaVersion === 2 && scenario.presentation?.revealMode === 'stepwise' ? { revealedStageIndex: 0 } : {}),
      checked: false,
      result: null,
    })),
  }
}

export function calculateResult(scenario, entry) {
  const selected = new Set(entry.selectedSegmentIds)
  const segments = scenario.messages.flatMap((message) => [...(message.segments ?? []), ...(message.visuals ?? [])])
  const redFlags = segments.filter((segment) => segment.isRedFlag)
  const regularSegments = segments.filter((segment) => !segment.isRedFlag)
  const found = redFlags.filter((segment) => selected.has(segment.id)).map((segment) => segment.id)
  const missed = redFlags.filter((segment) => !selected.has(segment.id)).map((segment) => segment.id)
  const incorrect = regularSegments.filter((segment) => selected.has(segment.id)).map((segment) => segment.id)
  const actionCorrect = scenario.options.find((option) => option.id === entry.answerId)?.correct === true

  return {
    actionCorrect,
    points: actionCorrect ? 20 : 0,
    actionError: !actionCorrect,
    found,
    missed,
    incorrect,
  }
}

export function getStats(state, scenarios) {
  const outcomes = state.completedRounds.flatMap((round) => round.items)
  if (state.activeSession) {
    outcomes.push(...state.activeSession.items.filter((item) => item.checked))
  }

  const byId = new Map(scenarios.map((scenario) => [scenario.id, scenario]))
  const statsFor = (field) => {
    const groups = new Map()
    for (const outcome of outcomes) {
      const scenario = byId.get(outcome.scenarioId)
      if (!scenario || !outcome.result) continue
      const value = scenario[field]
      const current = groups.get(value) ?? { attempts: 0, errors: 0 }
      current.attempts += 1
      current.errors += outcome.result.actionError ? 1 : 0
      groups.set(value, current)
    }

    const ranked = [...groups.entries()].map(([name, values]) => ({
      name,
      ...values,
      ratio: values.errors / values.attempts,
    }))
    const maxRatio = Math.max(0, ...ranked.map((item) => item.ratio))
    return maxRatio > 0 ? ranked.filter((item) => item.ratio === maxRatio) : []
  }

  return {
    categoryLeaders: statsFor('category'),
    triggerLeaders: statsFor('trigger'),
    completedScenarioCount: outcomes.filter((item) => item.result).length,
  }
}

export function updateEntry(session, index, updater) {
  return {
    ...session,
    items: session.items.map((item, itemIndex) => itemIndex === index ? updater(item) : item),
  }
}
