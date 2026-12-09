// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from './App.jsx'
import scenarios from './data/scenarios.json'
import { createInitialState } from './game/game.js'
import { createPasswordRecord } from './auth/password.js'
import { activateProfile, profileStateKey, registerProfileRecord, storeInitialProfileState } from './storage/profileStorage.js'
import { friendSessionStorageKey } from './game/friendChallenge.js'

// App gameplay tests use a test-only cloud adapter. Production code never reads
// these legacy keys; the gate's repository contract is tested separately.
vi.mock('./auth/SupabaseAuthGate.jsx', () => ({
  SupabaseAuthGate: ({ children }) => {
    const key = 'nepopadis.v2.user.ui-test-profile.state'
    const raw = localStorage.getItem(key)
    const gameState = raw ? JSON.parse(raw) : null
    if (!gameState) return null
    const record = {
      user_id: 'ui-test-profile',
      display_name: 'Тестовый профиль',
      state_version: 1,
      revision: 0,
      game_state: gameState,
    }
    return children({
      user: { id: 'ui-test-profile', email: 'test@example.test' },
      record,
      persistState: (next) => localStorage.setItem(key, JSON.stringify(next)),
      onSignOut: () => {},
      restoreToken: 0,
    })
  },
}))

const profile = { id: 'ui-test-profile', name: 'Тестовый профиль', usernameKey: 'тестовый профиль' }

beforeEach(async () => {
  localStorage.clear()
  const passwordRecord = await createPasswordRecord('temporary-test-password')
  registerProfileRecord({ ...profile, ...passwordRecord })
  storeInitialProfileState(profile, createInitialState(profile))
  activateProfile(profile)
})

afterEach(() => {
  cleanup()
  window.history.replaceState({}, '', '/')
  localStorage.clear()
})

function savedState() {
  return JSON.parse(localStorage.getItem(profileStateKey(profile.id)))
}

async function enterLocalMode() {
  await screen.findByRole('button', { name: /начать раунд|продолжить раунд/i })
}

async function resumeRound(user) {
  const resume = screen.queryByRole('button', { name: /продолжить раунд/i })
  if (resume) await user.click(resume)
  if (screen.queryByRole('region', { name: 'Результат выбранного действия' })) return
  if (screen.queryByText('ВАШ ВЫБОР ЗАФИКСИРОВАН') || screen.queryByRole('button', { name: 'Проверить' })) return
  await revealScenario(user)
}

async function startScenario(user) {
  render(<App />)
  await enterLocalMode()
  await user.click(screen.getByRole('button', { name: /начать раунд/i }))
  const state = savedState()
  const entry = state.activeSession.items[state.activeSession.index]
  const scenario = scenarios.find((item) => item.id === entry.scenarioId)
  await revealScenario(user)
  return { scenario, entry }
}

async function revealScenario(user) {
  const maxRevealSteps = 20
  for (let step = 0; step < maxRevealSteps; step += 1) {
    if (document.querySelector('.answer-block')) return
    const continueButton = screen.queryByRole('button', { name: 'Продолжить' })
    if (!continueButton) throw new Error('Варианты ответа и кнопка «Продолжить» не появились.')
    await user.click(continueButton)
  }
  throw new Error(`Варианты ответа не появились за ${maxRevealSteps} шагов раскрытия.`)
}

async function chooseActionAndFlags(user, scenario) {
  const correct = scenario.options.find((option) => option.correct)
  await user.click(screen.getByRole('button', { name: correct.text }))
  const redFlag = scenario.messages.flatMap((message) => [...(message.segments ?? []), ...(message.visuals ?? [])]).find((segment) => segment.isRedFlag)
  if (redFlag) {
    const target = document.querySelector(`[data-segment-id="${redFlag.id}"]`)
    await user.click(target)
  }
  return { correct, redFlag }
}

describe('игровой интерфейс и восстановление раунда', () => {
  it('проходит гостевую ссылку без Auth и хранит её отдельно от личной записи', async () => {
    const user = userEvent.setup()
    const ids = scenarios.slice(0, 5).map((scenario) => scenario.id)
    const personalBefore = localStorage.getItem(profileStateKey(profile.id))
    const profilesBefore = localStorage.getItem('nepopadis.v2.profiles')
    window.history.replaceState({}, '', `/?friend=${ids.join(',')}`)

    render(<App />)
    expect(screen.getByRole('heading', { name: 'Проверьте, как вы распознаёте мошенничество' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Начать тест' }))

    expect(localStorage.getItem(friendSessionStorageKey(ids))).toBeTruthy()
    expect(localStorage.getItem(profileStateKey(profile.id))).toBe(personalBefore)
    expect(localStorage.getItem('nepopadis.v2.profiles')).toBe(profilesBefore)
  })
  it('открывает создание теста для друга и возвращает на главную без изменения прогресса', async () => {
    const user = userEvent.setup()
    render(<App />)
    await enterLocalMode()
    const before = localStorage.getItem(profileStateKey(profile.id))

    await user.click(screen.getByRole('button', { name: /создать тест для друга/i }))
    expect(screen.getByRole('heading', { name: 'Составьте тест для друга' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: /назад/i }))

    expect(screen.getByRole('heading', { name: 'Не дай себя обмануть' })).toBeTruthy()
    expect(localStorage.getItem(profileStateKey(profile.id))).toBe(before)
  })

  it('сообщает авторизованному игроку о доступности прогресса на других устройствах', async () => {
    render(<App />)
    await enterLocalMode()

    expect(screen.getByText('Прогресс сохраняется автоматически и доступен на других устройствах.')).toBeTruthy()
  })

  it('фиксирует проверку и не позволяет повторно изменить ответ или начислить очки', async () => {
    const user = userEvent.setup()
    const { scenario } = await startScenario(user)
    const { correct, redFlag } = await chooseActionAndFlags(user, scenario)
    await user.click(screen.getByRole('button', { name: 'Проверить' }))

    const before = savedState()
    const itemBefore = before.activeSession.items[before.activeSession.index]
    expect(itemBefore.checked).toBe(true)
    expect(itemBefore.result).toBeTruthy()

    cleanup()
    render(<App />)
    await enterLocalMode()
    await resumeRound(user)
    const after = savedState()
    const itemAfter = after.activeSession.items[after.activeSession.index]
    expect(itemAfter.result).toEqual(itemBefore.result)
    expect(after.activeSession.score).toBe(before.activeSession.score)
    expect(screen.queryByRole('button', { name: 'Проверить' })).toBeNull()
    expect(screen.getByRole('region', { name: 'Результат выбранного действия' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: itemBefore.result.actionCorrect ? '+20 очков' : '0 очков' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: correct.text })).toBeNull()
    if (redFlag) expect(document.querySelector(`[data-segment-id="${redFlag.id}"]`)).toBeNull()
  })

  it('восстанавливает выбранный ответ и флаги до проверки после повторного монтирования', async () => {
    const user = userEvent.setup()
    const { scenario } = await startScenario(user)
    const { correct, redFlag } = await chooseActionAndFlags(user, scenario)
    const before = savedState()
    cleanup()
    render(<App />)
    await enterLocalMode()
    await resumeRound(user)

    expect(screen.getByText(scenario.title)).toBeTruthy()
    expect(screen.getByText('ВАШ ВЫБОР ЗАФИКСИРОВАН')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Проверить' })).toBeTruthy()
    if (redFlag) expect(document.querySelector(`[data-segment-id="${redFlag.id}"]`)?.getAttribute('aria-pressed')).toBe('true')
    expect(savedState().activeSession.items[0].checked).toBe(false)
    expect(savedState().activeSession.items[0].selectedSegmentIds).toEqual(before.activeSession.items[0].selectedSegmentIds)
  })

  it('восстанавливает проверенный разбор и результат без повторного начисления', async () => {
    const user = userEvent.setup()
    const { scenario } = await startScenario(user)
    const { correct, redFlag } = await chooseActionAndFlags(user, scenario)
    await user.click(screen.getByRole('button', { name: 'Проверить' }))
    const before = savedState()
    const checkedItem = before.activeSession.items[0]
    expect(checkedItem.checked).toBe(true)
    expect(checkedItem.answerId).toBe(correct.id)
    expect(checkedItem.selectedSegmentIds).toContain(redFlag.id)
    expect(checkedItem.result).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Результат выбранного действия' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: checkedItem.result.actionCorrect ? '+20 очков' : '0 очков' })).toBeTruthy()

    cleanup()
    render(<App />)
    await enterLocalMode()
    await resumeRound(user)

    expect(screen.getByRole('region', { name: 'Результат выбранного действия' })).toBeTruthy()
    expect(screen.getByText(scenario.title)).toBeTruthy()
    const restored = savedState().activeSession.items[0]
    expect(restored.answerId).toBe(correct.id)
    expect(restored.selectedSegmentIds).toEqual(checkedItem.selectedSegmentIds)
    expect(restored.checked).toBe(true)
    expect(restored.result).toEqual(checkedItem.result)
    expect(savedState().activeSession.score).toBe(before.activeSession.score)
    expect(screen.queryByRole('button', { name: 'Проверить' })).toBeNull()
    expect(screen.queryByRole('button', { name: correct.text })).toBeNull()
  })
})
