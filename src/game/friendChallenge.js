import { calculateResult } from './game.js'

export const FRIEND_CHALLENGE_KEY = 'nepopadis.friendChallenge.v1'
export const MAX_FRIEND_URL_LENGTH = 1800

export function friendSessionStorageKey(ids) {
  return `${FRIEND_CHALLENGE_KEY}.${ids.join('.')}`
}

export function validateFriendScenarioIds(rawIds, scenarios) {
  if (!Array.isArray(rawIds) || rawIds.length !== 5 || rawIds.some((id) => typeof id !== 'string' || !/^[a-z0-9-]{1,80}$/i.test(id))) return null
  if (new Set(rawIds).size !== 5) return null
  const known = new Set(scenarios.map((scenario) => scenario.id))
  return rawIds.every((id) => known.has(id)) ? [...rawIds] : null
}

export function createFriendChallengeUrl(ids, scenarios, origin = window.location.origin, pathname = '/ne-popadis/') {
  const validIds = validateFriendScenarioIds(ids, scenarios)
  if (!validIds) return null
  const url = new URL(pathname, origin)
  url.searchParams.set('friend', validIds.join(','))
  return url.href.length <= MAX_FRIEND_URL_LENGTH ? url.href : null
}

export function readFriendChallenge(search, scenarios) {
  const params = new URLSearchParams(search)
  if (!params.has('friend')) return { kind: 'none' }
  if (params.getAll('friend').length !== 1 || search.length > MAX_FRIEND_URL_LENGTH) return { kind: 'invalid' }
  const raw = params.get('friend')
  const ids = raw?.split(',')
  const validIds = validateFriendScenarioIds(ids, scenarios)
  return validIds ? { kind: 'valid', ids: validIds } : { kind: 'invalid' }
}

export function createFriendSession(ids, scenarios) {
  const validIds = validateFriendScenarioIds(ids, scenarios)
  if (!validIds) return null
  return {
    id: crypto.randomUUID(),
    startedAt: new Date().toISOString(),
    index: 0,
    score: 0,
    items: validIds.map((scenarioId) => {
      const scenario = scenarios.find((item) => item.id === scenarioId)
      return {
        scenarioId,
        answerId: null,
        selectedSegmentIds: [],
        ...(scenario.schemaVersion === 2 && scenario.presentation?.revealMode === 'stepwise' ? { revealedStageIndex: 0 } : {}),
        checked: false,
        result: null,
      }
    }),
  }
}

function isValidFriendResult(result, scenario, entry) {
  if (!result || typeof result !== 'object'
    || typeof result.actionCorrect !== 'boolean'
    || typeof result.actionError !== 'boolean'
    || result.actionError === result.actionCorrect
    || result.points !== (result.actionCorrect ? 20 : 0)) return false
  for (const field of ['found', 'missed', 'incorrect']) {
    if (!Array.isArray(result[field]) || result[field].some((id) => typeof id !== 'string')) return false
  }
  const expected = calculateResult(scenario, entry)
  return result.actionCorrect === expected.actionCorrect
    && result.actionError === expected.actionError
    && result.points === expected.points
    && ['found', 'missed', 'incorrect'].every((field) => result[field].length === expected[field].length
      && result[field].every((id, index) => id === expected[field][index]))
}

export function validateFriendSession(ids, session, scenarios) {
  const validIds = validateFriendScenarioIds(ids, scenarios)
  if (!validIds || !session || typeof session !== 'object'
    || typeof session.id !== 'string' || !session.id
    || typeof session.startedAt !== 'string' || !Number.isFinite(Date.parse(session.startedAt))
    || !Number.isInteger(session.index) || session.index < 0 || session.index > 5
    || !Number.isInteger(session.score) || session.score < 0 || session.score > 100
    || !Array.isArray(session.items) || session.items.length !== 5) return false

  const scenarioById = new Map(scenarios.map((scenario) => [scenario.id, scenario]))
  let score = 0
  for (let index = 0; index < validIds.length; index += 1) {
    const item = session.items[index]
    const scenario = scenarioById.get(validIds[index])
    const segments = scenario.messages.flatMap((message) => [...(message.segments ?? []), ...(message.visuals ?? [])])
    const segmentIds = new Set(segments.map((segment) => segment.id))
    const answerIds = new Set(scenario.options.map((option) => option.id))
    if (!item || item.scenarioId !== validIds[index]
      || (item.answerId !== null && (typeof item.answerId !== 'string' || !answerIds.has(item.answerId)))
      || !Array.isArray(item.selectedSegmentIds)
      || item.selectedSegmentIds.some((id) => typeof id !== 'string' || !segmentIds.has(id))
      || new Set(item.selectedSegmentIds).size !== item.selectedSegmentIds.length
      || typeof item.checked !== 'boolean'
      || (item.checked && (!item.answerId || !isValidFriendResult(item.result, scenario, item)))
      || (!item.checked && item.result !== null)) return false

    if (item.revealedStageIndex !== undefined) {
      const stageCount = scenario.presentation?.stages?.length ?? 0
      if (!Number.isInteger(item.revealedStageIndex) || item.revealedStageIndex < 0 || item.revealedStageIndex >= stageCount) return false
    }
    if (!item.answerId && (item.selectedSegmentIds.length > 0 || item.checked)) return false
    if (item.answerId && scenario.presentation?.revealMode === 'stepwise'
      && item.revealedStageIndex !== scenario.presentation.stages.length - 1) return false
    if (index < session.index && !item.checked) return false
    if (index > session.index && (item.answerId !== null || item.selectedSegmentIds.length > 0 || item.checked)) return false
    if (item.checked) score += item.result.points
  }

  if (score !== session.score) return false
  if (session.index === 5) {
    return session.items.every((item) => item.checked)
      && typeof session.completedAt === 'string'
      && Number.isFinite(Date.parse(session.completedAt))
  }
  return session.completedAt === undefined
}

export function readFriendSessionState(ids, scenarios) {
  try {
    const raw = localStorage.getItem(friendSessionStorageKey(ids))
    if (!raw) return { kind: 'missing' }
    const saved = JSON.parse(raw)
    if (JSON.stringify(saved.scenarioIds) !== JSON.stringify(ids) || !validateFriendSession(ids, saved.session, scenarios)) return { kind: 'corrupt' }
    return { kind: 'valid', session: saved.session }
  } catch { return { kind: 'corrupt' } }
}

export function saveFriendSession(ids, session) {
  localStorage.setItem(friendSessionStorageKey(ids), JSON.stringify({ scenarioIds: ids, session }))
}

export function clearFriendSession(ids) {
  localStorage.removeItem(friendSessionStorageKey(ids))
}
