import { createInitialState } from '../game/game.js'
import { normalizeMistakeTrainingState } from '../practice/mistakeTraining.js'

export const PROFILE_LIST_KEY = 'nepopadis.v2.profiles'
export const ACTIVE_PROFILE_KEY = 'nepopadis.v2.activeProfileId'
export const LEGACY_STATE_KEY = 'nepopadis.v1.user.local.state'

export function profileStateKey(profileId) {
  return `nepopadis.v2.user.${profileId}.state`
}

const isString = (value) => typeof value === 'string'
const isStringArray = (value) => Array.isArray(value) && value.every(isString)
const isDateString = (value) => isString(value) && Number.isFinite(Date.parse(value))

function validResult(value) {
  return value === null || (value && typeof value === 'object'
    && typeof value.actionCorrect === 'boolean'
    && typeof value.actionError === 'boolean'
    && value.actionError === !value.actionCorrect
    && value.points === (value.actionCorrect ? 20 : 0)
    && isStringArray(value.found) && isStringArray(value.missed) && isStringArray(value.incorrect))
}

function validItem(item) {
  return item && typeof item === 'object' && isString(item.scenarioId)
    && (item.answerId === null || isString(item.answerId))
    && isStringArray(item.selectedSegmentIds)
    && (item.revealedStageIndex === undefined || (Number.isInteger(item.revealedStageIndex) && item.revealedStageIndex >= 0))
    && typeof item.checked === 'boolean' && validResult(item.result)
    && (item.checked ? item.result !== null : item.result === null)
}

function validSession(session, training = false) {
  return session === null || (session && typeof session === 'object'
    && isString(session.id) && isDateString(session.startedAt)
    && Array.isArray(session.items) && session.items.length > 0 && session.items.every(validItem)
    && Number.isInteger(session.index) && session.index >= 0 && session.index < session.items.length
    && (training || (Number.isFinite(session.score) && session.score >= 0 && session.score <= 100)))
}

function validRound(round) {
  return round && validSession(round) && isDateString(round.completedAt)
    && Number.isFinite(round.score) && round.score >= 0 && round.score <= 100
    && round.score === round.items.reduce((sum, item) => sum + (item.result?.points ?? 0), 0)
    && round.items.every((item) => item.checked && item.result !== null)
}

export function isValidProfileState(state, profile) {
  if (!state || typeof state !== 'object' || Array.isArray(state)) return false
  if (!state.profile || state.profile.id !== profile.id || state.profile.name !== profile.name) return false
  if (!validSession(state.activeSession) || !Array.isArray(state.completedRounds) || !state.completedRounds.every(validRound)) return false
  if (state.lastRound !== null && !validRound(state.lastRound)) return false
  const training = state.mistakeTraining
  if (!training || typeof training !== 'object' || !validSession(training.activeSession, true)) return false
  if (training.lastActionByScenario !== null && (!training.lastActionByScenario || typeof training.lastActionByScenario !== 'object' || Array.isArray(training.lastActionByScenario)
    || !Object.values(training.lastActionByScenario).every((item) => item && typeof item.actionCorrect === 'boolean'))) return false
  const summary = training.lastSessionSummary
  if (summary !== null && (!summary || typeof summary !== 'object' || !isDateString(summary.completedAt)
    || !isStringArray(summary.correctedScenarioIds) || !isStringArray(summary.remainingScenarioIds))) return false
  return true
}

export function readProfiles() {
  try {
    const value = JSON.parse(localStorage.getItem(PROFILE_LIST_KEY) || '[]')
    return Array.isArray(value) ? value.filter((profile) => profile?.id && profile?.name && profile?.usernameKey) : []
  } catch {
    return []
  }
}

export function hasLegacyState() {
  return localStorage.getItem(LEGACY_STATE_KEY) !== null
}

export function readProfileState(profile) {
  const stored = localStorage.getItem(profileStateKey(profile.id))
  if (stored === null) return createInitialState(profile)
  try {
    const parsed = JSON.parse(stored)
    const state = normalizeMistakeTrainingState({ ...createInitialState(profile), ...parsed, profile: parsed.profile ?? { id: profile.id, name: profile.name } })
    if (!isValidProfileState(state, profile)) throw new Error('invalid profile state')
    return state
  } catch {
    throw new Error('Не удалось прочитать сохраненные данные профиля. Данные не изменены.')
  }
}

export function saveProfileState(profile, state) {
  const key = profileStateKey(profile.id)
  const serialized = JSON.stringify(state)
  localStorage.setItem(key, serialized)
  const verifiedRaw = localStorage.getItem(key)
  if (!verifiedRaw || JSON.stringify(JSON.parse(verifiedRaw)) !== serialized) {
    throw new Error('Не удалось проверить сохранение прогресса.')
  }
}

export function getActiveProfile(profiles) {
  try {
    const id = localStorage.getItem(ACTIVE_PROFILE_KEY)
    return profiles.find((profile) => profile.id === id) ?? null
  } catch {
    return null
  }
}

export function activateProfile(profile) {
  localStorage.setItem(ACTIVE_PROFILE_KEY, profile.id)
  if (localStorage.getItem(ACTIVE_PROFILE_KEY) !== profile.id) throw new Error('Не удалось сохранить текущий профиль.')
}

export function clearActiveProfile() {
  localStorage.removeItem(ACTIVE_PROFILE_KEY)
}

function normalizeUsername(name) {
  return name.trim().toLocaleLowerCase('ru-RU')
}

export function usernameKey(name) {
  return normalizeUsername(name)
}

function writeProfileList(profiles) {
  const serialized = JSON.stringify(profiles)
  localStorage.setItem(PROFILE_LIST_KEY, serialized)
  const verifiedRaw = localStorage.getItem(PROFILE_LIST_KEY)
  const verified = verifiedRaw ? JSON.parse(verifiedRaw) : null
  if (!Array.isArray(verified) || JSON.stringify(verified) !== serialized) {
    throw new Error('Не удалось проверить сохранение профиля.')
  }
}

export function registerProfileRecord(record) {
  const profiles = readProfiles()
  if (profiles.some((profile) => profile.usernameKey === record.usernameKey)) {
    throw new Error('Профиль с таким именем уже существует. Войдите в него или выберите другое имя.')
  }
  const next = [...profiles, record]
  writeProfileList(next)
  return next
}

export function storeInitialProfileState(profile, state) {
  const key = profileStateKey(profile.id)
  if (localStorage.getItem(key) === null) saveProfileState(profile, state)
}

export function migrateLegacyState(profile) {
  const raw = localStorage.getItem(LEGACY_STATE_KEY)
  if (raw === null) return createInitialState(profile)

  let oldState
  try {
    oldState = JSON.parse(raw)
  } catch {
    throw new Error('Старый прогресс поврежден и не был перенесен. Исходные данные сохранены.')
  }
  if (!oldState || typeof oldState !== 'object' || !Array.isArray(oldState.completedRounds)) {
    throw new Error('Формат старого прогресса не распознан. Исходные данные сохранены.')
  }

  const key = profileStateKey(profile.id)
  let migratedState
  const existingState = localStorage.getItem(key)
  if (existingState !== null) {
    try {
      migratedState = JSON.parse(existingState)
    } catch {
      throw new Error('Найден профиль миграции с поврежденными данными. Старый прогресс сохранен.')
    }
  } else {
    migratedState = { ...createInitialState(profile), ...oldState, profile: { id: profile.id, name: profile.name } }
    localStorage.setItem(key, JSON.stringify(migratedState))
  }

  const verifiedRaw = localStorage.getItem(key)
  const verifiedState = verifiedRaw ? JSON.parse(verifiedRaw) : null
  if (!verifiedState || JSON.stringify(verifiedState) !== JSON.stringify(migratedState)) {
    throw new Error('Не удалось проверить перенос прогресса. Исходные данные сохранены.')
  }

  const profiles = readProfiles()
  const existingProfile = profiles.find((item) => item.id === profile.id)
  if (existingProfile && (existingProfile.passwordHash !== profile.passwordHash
    || existingProfile.passwordSalt !== profile.passwordSalt
    || existingProfile.usernameKey !== profile.usernameKey)) {
    throw new Error('Найден другой профиль переноса. Старый прогресс сохранен без изменений.')
  }
  if (!existingProfile) writeProfileList([...profiles, profile])
  const verifiedProfile = readProfiles().find((item) => item.id === profile.id)
  if (!verifiedProfile || verifiedProfile.passwordHash !== profile.passwordHash
    || verifiedProfile.passwordSalt !== profile.passwordSalt
    || verifiedProfile.usernameKey !== profile.usernameKey) {
    throw new Error('Профиль не сохранился. Старый прогресс сохранен.')
  }

  activateProfile(profile)
  const migrationMatchesSource = ['activeSession', 'completedRounds', 'lastRound']
    .every((field) => JSON.stringify(verifiedState[field] ?? null) === JSON.stringify(oldState[field] ?? null))
  if (migrationMatchesSource) localStorage.removeItem(LEGACY_STATE_KEY)
  return { ...createInitialState(profile), ...verifiedState, profile: { id: profile.id, name: profile.name } }
}

export function createProfileRecord(name, passwordRecord) {
  const trimmedName = name.trim()
  return {
    id: crypto.randomUUID(),
    name: trimmedName,
    usernameKey: normalizeUsername(trimmedName),
    ...passwordRecord,
    createdAt: new Date().toISOString(),
  }
}

