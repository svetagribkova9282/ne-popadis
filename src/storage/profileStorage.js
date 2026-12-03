import { createInitialState } from '../game/game.js'
import { normalizeMistakeTrainingState } from '../practice/mistakeTraining.js'

export const PROFILE_LIST_KEY = 'nepopadis.v2.profiles'
export const ACTIVE_PROFILE_KEY = 'nepopadis.v2.activeProfileId'
export const LEGACY_STATE_KEY = 'nepopadis.v1.user.local.state'

export function profileStateKey(profileId) {
  return `nepopadis.v2.user.${profileId}.state`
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
  try {
    const stored = localStorage.getItem(profileStateKey(profile.id))
    return stored
      ? normalizeMistakeTrainingState({ ...createInitialState(profile), ...JSON.parse(stored) })
      : createInitialState(profile)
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

