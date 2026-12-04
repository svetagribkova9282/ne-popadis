// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from './App.jsx'
import scenarios from './data/scenarios.json'
import { FRIEND_CHALLENGE_KEY, friendSessionStorageKey } from './game/friendChallenge.js'
import { createInitialState } from './game/game.js'
import { ACTIVE_PROFILE_KEY, PROFILE_LIST_KEY, profileStateKey } from './storage/profileStorage.js'

const ids = scenarios.slice(0, 5).map((scenario) => scenario.id)
const ordinaryProfile = { id: 'ordinary-test-profile', name: 'Основной профиль', usernameKey: 'основной профиль' }
const ordinaryStateKey = profileStateKey(ordinaryProfile.id)
const ordinaryStateSnapshot = JSON.stringify(createInitialState(ordinaryProfile))

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem(PROFILE_LIST_KEY, JSON.stringify([ordinaryProfile]))
  localStorage.setItem(ACTIVE_PROFILE_KEY, ordinaryProfile.id)
  localStorage.setItem(ordinaryStateKey, ordinaryStateSnapshot)
  localStorage.setItem('unrelated-key', 'leave-me')
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  window.history.replaceState({}, '', '/')
})

function openChallenge(challengeIds = ids) {
  window.history.replaceState({}, '', `/ne-popadis/?friend=${encodeURIComponent(challengeIds.join(','))}`)
  return render(<App />)
}

function storedSession(challengeIds = ids) {
  const saved = JSON.parse(localStorage.getItem(friendSessionStorageKey(challengeIds)))
  return saved.session
}

async function revealUntilOptions(user) {
  for (let step = 0; step < 24; step += 1) {
    if (document.querySelector('.answer-block')) return
    const continueButton = screen.queryByRole('button', { name: 'Продолжить' })
    if (!continueButton) throw new Error('В текущей ситуации не появились варианты ответа или кнопка раскрытия.')
    await user.click(continueButton)
  }
  throw new Error('Сообщения не раскрылись до появления вариантов действия.')
}

async function chooseCorrectActionAndRedFlag(user, scenario) {
  const correct = scenario.options.find((option) => option.correct)
  await user.click(screen.getByRole('button', { name: correct.text }))
  const redFlag = scenario.messages.flatMap((message) => [...(message.segments ?? []), ...(message.visuals ?? [])]).find((segment) => segment.isRedFlag)
  if (redFlag) {
    const element = document.querySelector(`[data-segment-id="${redFlag.id}"]`)
    if (!element) throw new Error(`Красный флаг ${redFlag.id} не найден после выбора действия.`)
    await user.click(element)
  }
  return { correct, redFlag }
}

describe('гостевой тест по ссылке', () => {
  it('открывает приглашение без регистрации и не требует существующих профилей', () => {
    localStorage.removeItem('nepopadis.v2.profiles')
    localStorage.removeItem(ACTIVE_PROFILE_KEY)
    localStorage.removeItem(ordinaryStateKey)
    openChallenge()

    expect(screen.getByRole('heading', { name: 'Проверьте, как вы распознаёте мошенничество' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Начать тест' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Войти в профиль' })).toBeNull()
  })

  it.each([
    ['повторяющимися ID', [ids[0], ids[0], ...ids.slice(2)]],
    ['неизвестным ID', [...ids.slice(0, 4), 'unknown-scenario']],
  ])('показывает понятную ошибку для ссылки с %s', (_label, invalidIds) => {
    openChallenge(invalidIds)
    expect(screen.getByRole('heading', { name: 'Не удалось открыть тест' })).toBeTruthy()
    expect(screen.getByText(/пять разных ситуаций/i)).toBeTruthy()
    expect(localStorage.getItem(ordinaryStateKey)).toBe(ordinaryStateSnapshot)
    expect(localStorage.getItem(ACTIVE_PROFILE_KEY)).toBe(ordinaryProfile.id)
    expect(localStorage.getItem(PROFILE_LIST_KEY)).toBe(JSON.stringify([ordinaryProfile]))
  })

  it('проходит пять сценариев в порядке ссылки и показывает отдельный итог 100 из 100', async () => {
    const user = userEvent.setup()
    const selectedIds = [scenarios[4].id, scenarios[1].id, scenarios[3].id, scenarios[0].id, scenarios[2].id]
    const selectedScenarios = selectedIds.map((id) => scenarios.find((scenario) => scenario.id === id))
    openChallenge(selectedIds)
    await user.click(screen.getByRole('button', { name: 'Начать тест' }))

    for (let index = 0; index < selectedScenarios.length; index += 1) {
      const currentScenario = selectedScenarios[index]
      expect(screen.getByText(currentScenario.title)).toBeTruthy()
      expect(screen.getByText(`Ситуация ${index + 1} из 5`)).toBeTruthy()
      await revealUntilOptions(user)
      await chooseCorrectActionAndRedFlag(user, currentScenario)
      await user.click(screen.getByRole('button', { name: 'Проверить' }))
      expect(screen.getByRole('region', { name: 'Результат выбранного действия' })).toBeTruthy()
      expect(storedSession(selectedIds).items[index].result.points).toBe(20)
      if (index < 4) await user.click(screen.getByRole('button', { name: 'Следующий сценарий' }))
      else await user.click(screen.getByRole('button', { name: 'К итогу раунда' }))
    }

    expect(screen.getByText('ВАШ РЕЗУЛЬТАТ')).toBeTruthy()
    expect(screen.getByText('100')).toBeTruthy()
    expect(screen.getByText('5 правильных ответов из 5')).toBeTruthy()
    expect(storedSession(selectedIds).items.map((item) => item.scenarioId)).toEqual(selectedIds)
    expect(storedSession(selectedIds).index).toBe(5)
    expect(localStorage.getItem(ordinaryStateKey)).toBe(ordinaryStateSnapshot)
    expect(localStorage.getItem(ACTIVE_PROFILE_KEY)).toBe(ordinaryProfile.id)
    expect(localStorage.getItem(PROFILE_LIST_KEY)).toBe(JSON.stringify([ordinaryProfile]))
    expect(localStorage.getItem('unrelated-key')).toBe('leave-me')
    expect(localStorage.getItem(FRIEND_CHALLENGE_KEY)).toBeNull()
  })

  it('восстанавливает выбранный ответ и флаги до проверки после повторного монтирования', async () => {
    const user = userEvent.setup()
    const firstScenario = scenarios.find((scenario) => scenario.id === ids[0])
    const { unmount } = openChallenge()
    await user.click(screen.getByRole('button', { name: 'Начать тест' }))
    await revealUntilOptions(user)
    const { correct, redFlag } = await chooseCorrectActionAndRedFlag(user, firstScenario)
    const before = storedSession()
    expect(before.items[0].checked).toBe(false)
    unmount()
    render(<App />)

    expect(screen.getByText(firstScenario.title)).toBeTruthy()
    expect(screen.getByText('ВАШ ВЫБОР ЗАФИКСИРОВАН')).toBeTruthy()
    expect(screen.getByText(correct.text)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Проверить' })).toBeTruthy()
    if (redFlag) expect(document.querySelector(`[data-segment-id="${redFlag.id}"]`)?.getAttribute('aria-pressed')).toBe('true')
    expect(storedSession().items[0].answerId).toBe(correct.id)
    expect(storedSession().items[0].selectedSegmentIds).toEqual(before.items[0].selectedSegmentIds)
    expect(storedSession().score).toBe(0)
  })

  it('восстанавливает разбор после проверки и не начисляет очки повторно', async () => {
    const user = userEvent.setup()
    const firstScenario = scenarios.find((scenario) => scenario.id === ids[0])
    const { unmount } = openChallenge()
    await user.click(screen.getByRole('button', { name: 'Начать тест' }))
    await revealUntilOptions(user)
    const { correct } = await chooseCorrectActionAndRedFlag(user, firstScenario)
    await user.click(screen.getByRole('button', { name: 'Проверить' }))
    const before = storedSession()
    expect(before.items[0].checked).toBe(true)
    expect(before.score).toBe(20)
    unmount()
    render(<App />)

    expect(screen.getByRole('region', { name: 'Результат выбранного действия' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: '+20 очков' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Проверить' })).toBeNull()
    expect(screen.queryByRole('button', { name: correct.text })).toBeNull()
    expect(storedSession().items[0]).toEqual(before.items[0])
    expect(storedSession().score).toBe(before.score)
    expect(localStorage.getItem(ordinaryStateKey)).toBe(ordinaryStateSnapshot)
  })

  it('изолирует сессии по набору ID и предлагает безопасно восстановиться после повреждения', async () => {
    const user = userEvent.setup()
    const otherIds = scenarios.slice(5, 10).map((scenario) => scenario.id)
    localStorage.setItem(friendSessionStorageKey(ids), 'not-json')
    openChallenge(otherIds)
    await user.click(screen.getByRole('button', { name: 'Начать тест' }))
    expect(screen.getByText('Ситуация 1 из 5')).toBeTruthy()
    expect(localStorage.getItem(friendSessionStorageKey(ids))).toBe('not-json')
    expect(localStorage.getItem(friendSessionStorageKey(otherIds))).not.toBeNull()
    expect(localStorage.getItem(ordinaryStateKey)).toBe(ordinaryStateSnapshot)

    cleanup()
    window.history.replaceState({}, '', `/ne-popadis/?friend=${encodeURIComponent(ids.join(','))}`)
    localStorage.setItem(friendSessionStorageKey(ids), JSON.stringify({ scenarioIds: ids, session: { items: null } }))
    render(<App />)
    expect(screen.getByRole('heading', { name: 'Не удалось восстановить тест' })).toBeTruthy()
    expect(localStorage.getItem(friendSessionStorageKey(ids))).toContain('"items":null')
    await user.click(screen.getByRole('button', { name: 'Начать тест заново' }))
    expect(screen.getByText('Ситуация 1 из 5')).toBeTruthy()
    expect(localStorage.getItem(ordinaryStateKey)).toBe(ordinaryStateSnapshot)
  })

  it('позволяет начать гостевое прохождение заново из активной ситуации', async () => {
    const user = userEvent.setup()
    openChallenge()
    await user.click(screen.getByRole('button', { name: 'Начать тест' }))
    await revealUntilOptions(user)
    await user.click(screen.getByRole('button', { name: 'Начать тест заново' }))

    expect(screen.getByText('Ситуация 1 из 5')).toBeTruthy()
    expect(storedSession().index).toBe(0)
    expect(storedSession().items.every((item) => item.answerId === null && !item.checked)).toBe(true)
  })
})
