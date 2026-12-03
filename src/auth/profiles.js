import { createPasswordRecord, verifyPassword } from './password.js'
import { createInitialState } from '../game/game.js'
import {
  activateProfile,
  createProfileRecord,
  migrateLegacyState,
  readProfiles,
  readProfileState,
  registerProfileRecord,
  saveProfileState,
  storeInitialProfileState,
  usernameKey,
} from '../storage/profileStorage.js'

function validateCredentials(name, password, registering) {
  const cleanName = name.trim()
  if (cleanName.length < 2 || cleanName.length > 32) throw new Error('Имя должно содержать от 2 до 32 символов.')
  if (registering && (password.length < 8 || password.length > 128)) {
    throw new Error('Пароль должен содержать от 8 до 128 символов.')
  }
  if (!password) throw new Error('Введите пароль.')
  return cleanName
}

export async function registerLocalProfile(name, password, { migrate = false } = {}) {
  const cleanName = validateCredentials(name, password, true)
  if (migrate && readProfiles().some((profile) => profile.usernameKey === usernameKey(cleanName) && profile.id !== 'legacy-local')) {
    throw new Error('Профиль с таким именем уже существует. Выберите другое имя для переноса старого прогресса.')
  }
  const passwordRecord = await createPasswordRecord(password)
  const profile = migrate
    ? { ...createProfileRecord(cleanName, passwordRecord), id: 'legacy-local', migratedLegacy: true }
    : createProfileRecord(cleanName, passwordRecord)

  if (migrate) {
    const state = migrateLegacyState(profile)
    return { profile, state, profiles: readProfiles() }
  }

  const profiles = registerProfileRecord(profile)
  const state = createInitialState(profile)
  try {
    storeInitialProfileState(profile, state)
    activateProfile(profile)
  } catch (error) {
    localStorage.setItem('nepopadis.v2.profiles', JSON.stringify(profiles.filter((item) => item.id !== profile.id)))
    throw error
  }
  return { profile, state, profiles }
}

export async function loginLocalProfile(name, password) {
  const cleanName = validateCredentials(name, password, false)
  const key = usernameKey(cleanName)
  const profile = readProfiles().find((item) => item.usernameKey === key)
  if (!profile || !(await verifyPassword(password, profile))) {
    throw new Error('Имя или пароль не подошли.')
  }
  const state = readProfileState(profile)
  activateProfile(profile)
  return { profile, state }
}

