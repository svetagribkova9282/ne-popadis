import { createInitialState } from '../game/game.js'
import { normalizeMistakeTrainingState } from '../practice/mistakeTraining.js'
import { isValidProfileState } from './profileStorage.js'

export const USER_GAME_STATE_VERSION = 1
const USER_GAME_DATA_COLUMNS = 'user_id,display_name,state_version,revision,game_state,created_at,updated_at'

export function normalizeDisplayName(value) {
  if (typeof value !== 'string') return ''
  const name = value.trim().slice(0, 80)
  return name.length > 0 ? name : ''
}

function parseRevision(value) {
  const revision = Number(value)
  if (!Number.isSafeInteger(revision) || revision < 0) {
    throw new Error('Сохранение имеет неверную ревизию. Данные не изменены.')
  }
  return revision
}

export function validateUserGameDataRow(row, user) {
  if (!row || row.user_id !== user?.id) {
    throw new Error('Не удалось подтвердить владельца игрового сохранения. Данные не изменены.')
  }

  const displayName = normalizeDisplayName(row.display_name)
  if (!displayName || Number(row.state_version) !== USER_GAME_STATE_VERSION) {
    throw new Error('Формат игрового сохранения не поддерживается. Данные не изменены.')
  }

  const profile = { id: user.id, name: displayName }
  const storedState = row.game_state
  if (!storedState || typeof storedState !== 'object' || Array.isArray(storedState)) {
    throw new Error('Игровое сохранение имеет неверную структуру. Данные не изменены.')
  }
  if (!['profile', 'activeSession', 'completedRounds', 'lastRound', 'mistakeTraining'].every((key) => Object.hasOwn(storedState, key))) {
    throw new Error('Игровое сохранение не содержит обязательные поля. Данные не изменены.')
  }

  let state
  try {
    state = normalizeMistakeTrainingState({
      ...createInitialState(profile),
      ...storedState,
      profile: storedState.profile,
    })
  } catch {
    throw new Error('Игровое сохранение имеет неверную структуру. Данные не изменены.')
  }
  if (!isValidProfileState(state, profile)) {
    throw new Error('Игровое сохранение не прошло проверку структуры. Данные не изменены.')
  }

  return {
    user_id: user.id,
    display_name: displayName,
    state_version: USER_GAME_STATE_VERSION,
    revision: parseRevision(row.revision),
    game_state: state,
    created_at: row.created_at ?? null,
    updated_at: row.updated_at ?? null,
  }
}

async function selectUserGameData(client, user) {
  const { data, error } = await client
    .from('user_game_data')
    .select(USER_GAME_DATA_COLUMNS)
    .eq('user_id', user.id)
    .maybeSingle()
  if (error) throw error
  return data ? validateUserGameDataRow(data, user) : null
}

async function insertInitialRow(client, user, displayName) {
  const profile = { id: user.id, name: displayName }
  const gameState = createInitialState(profile)
  const { data, error } = await client
    .from('user_game_data')
    .insert({
      user_id: user.id,
      display_name: displayName,
      state_version: USER_GAME_STATE_VERSION,
      game_state: gameState,
    })
    .select(USER_GAME_DATA_COLUMNS)
    .single()

  if (!error) return validateUserGameDataRow(data, user)

  // Two tabs may both observe the missing row. A unique-key collision means
  // another tab created it first; load that row rather than replacing it.
  if (error.code === '23505' || error.code === '409') {
    const racedRow = await selectUserGameData(client, user)
    if (racedRow) return racedRow
  }
  throw error
}

export async function loadOrCreateUserGameData(client, user) {
  if (!client || !user?.id) throw new Error('Для загрузки игрового сохранения нужна активная сессия.')
  const existing = await selectUserGameData(client, user)
  if (existing) return { kind: 'ready', record: existing }

  const displayName = normalizeDisplayName(user.user_metadata?.display_name)
  if (!displayName) return { kind: 'needs-display-name' }
  return { kind: 'ready', record: await insertInitialRow(client, user, displayName) }
}

export async function createInitialUserGameData(client, user, requestedName) {
  const displayName = normalizeDisplayName(requestedName)
  if (!displayName) throw new Error('Введите имя длиной от 1 до 80 символов.')

  // Recheck before INSERT in case another browser created the row while the
  // user was entering a display name.
  const existing = await selectUserGameData(client, user)
  if (existing) return existing
  return insertInitialRow(client, user, displayName)
}

export async function reloadUserGameData(client, user) {
  const record = await selectUserGameData(client, user)
  if (!record) throw new Error('Игровое сохранение не найдено. Оно не было перезаписано.')
  return record
}

export async function saveUserGameData(client, user, record, gameState) {
  if (!user?.id || record?.user_id !== user.id) {
    throw new Error('Сессия аккаунта изменилась. Сохранение остановлено.')
  }
  if (!isValidProfileState(gameState, { id: user.id, name: record.display_name })) {
    throw new Error('Новое игровое состояние не прошло проверку. Сохранение не отправлено.')
  }

  const { data, error } = await client.rpc('save_user_game_data', {
    p_expected_revision: record.revision,
    p_display_name: record.display_name,
    p_state_version: USER_GAME_STATE_VERSION,
    p_game_state: gameState,
  })
  if (error) throw error

  const result = Array.isArray(data) ? data[0] : data
  if (!result || typeof result.saved !== 'boolean') {
    throw new Error('Сервер вернул неполный ответ при сохранении.')
  }
  if (!result.saved) return { saved: false, record: null }

  return {
    saved: true,
    record: {
      ...record,
      revision: parseRevision(result.revision),
      game_state: gameState,
      updated_at: result.updated_at ?? null,
    },
  }
}
