import { CATEGORY_ORDER } from '../game/game.js'
import { getLearnedScenarioIds } from '../library/library.js'

const TRIGGER_ORDER = ['страх', 'срочность', 'доверие', 'рутина', 'жадность', 'авторитет']

function ordinaryCheckedItems(state) {
  const items = (state.completedRounds ?? []).flatMap((round) => round.items ?? [])
  items.push(...(state.activeSession?.items ?? []).filter((item) => item.checked))
  return items.filter((item) => item.checked && item.result && item.scenarioId)
}

function rateGroups(items, scenarios, field, order) {
  const scenarioById = new Map(scenarios.map((scenario) => [scenario.id, scenario]))
  const groups = new Map(order.map((key) => [key, { name: key, attempts: 0, errors: 0 }]))
  for (const item of items) {
    const scenario = scenarioById.get(item.scenarioId)
    const group = scenario && groups.get(scenario[field])
    if (!group) continue
    group.attempts += 1
    if (item.result.actionError === true || item.result.actionCorrect === false) group.errors += 1
  }
  return order.map((key) => groups.get(key)).map((group) => ({
    ...group,
    ratio: group.attempts ? group.errors / group.attempts : null,
  }))
}

export function getProgressData(state, scenarios) {
  const rounds = Array.isArray(state.completedRounds) ? state.completedRounds : []
  const scores = rounds.map((round) => round.score).filter((score) => Number.isFinite(score))
  const averageScore = scores.length ? Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length) : null
  const bestScore = scores.length ? Math.max(...scores) : null
  const attempts = ordinaryCheckedItems(state)
  const categories = rateGroups(attempts, scenarios, 'category', CATEGORY_ORDER)
  const triggers = rateGroups(attempts, scenarios, 'trigger', TRIGGER_ORDER)
  const observedTriggers = triggers.filter((item) => item.attempts > 0)
  const reliableTriggers = observedTriggers.filter((item) => item.attempts >= 2 && item.errors >= 2)
  const maxTriggerRatio = Math.max(0, ...reliableTriggers.map((item) => item.ratio))
  const difficultTriggers = maxTriggerRatio > 0
    ? reliableTriggers.filter((item) => item.ratio === maxTriggerRatio)
    : []

  return {
    completedRounds: rounds,
    roundCount: rounds.length,
    bestScore,
    averageScore,
    learnedCount: getLearnedScenarioIds(state).size,
    categories,
    triggers: difficultTriggers,
    triggerObservations: observedTriggers.reduce((total, item) => total + item.attempts, 0),
    triggerErrorCount: observedTriggers.reduce((total, item) => total + item.errors, 0),
  }
}

export function formatCompletedAt(value) {
  if (typeof value !== 'string') return 'Дата не сохранена'
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return 'Дата не сохранена'
  return new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }).format(date)
}
