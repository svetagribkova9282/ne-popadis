// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import scenarios from '../../data/scenarios.json'
import { FriendChallengeBuilder } from './FriendChallengeBuilder.jsx'

beforeEach(() => {
  window.history.replaceState({}, '', '/ne-popadis/')
})

afterEach(() => {
  cleanup()
  delete navigator.clipboard
  window.history.replaceState({}, '', '/')
})

function renderBuilder() {
  return render(<FriendChallengeBuilder scenarios={scenarios} onBack={vi.fn()} />)
}

async function selectScenarios(user, items) {
  for (const scenario of items) {
    await user.click(screen.getByRole('button', { name: `${scenario.title}. ${scenario.category}` }))
  }
}

describe('создание теста для друга', () => {
  it('показывает все реальные сценарии и включает генерацию только после выбора пяти', async () => {
    const user = userEvent.setup()
    renderBuilder()

    expect(screen.getAllByRole('button', { name: /\./ })).toHaveLength(20)
    for (const scenario of scenarios) {
      expect(screen.getByRole('button', { name: `${scenario.title}. ${scenario.category}` })).toBeTruthy()
    }
    const createButton = screen.getByRole('button', { name: 'Получить ссылку' })
    expect(createButton.disabled).toBe(true)
    expect(screen.getByText('Выбрано: 0 из 5')).toBeTruthy()

    await selectScenarios(user, scenarios.slice(0, 4))
    expect(screen.getByText('Выбрано: 4 из 5')).toBeTruthy()
    expect(createButton.disabled).toBe(true)
    await user.click(screen.getByRole('button', { name: `${scenarios[4].title}. ${scenarios[4].category}` }))

    expect(screen.getByText('Выбрано: 5 из 5')).toBeTruthy()
    expect(createButton.disabled).toBe(false)
  })

  it('ограничивает выбор пятью, но позволяет снять отметку и заменить ситуацию', async () => {
    const user = userEvent.setup()
    renderBuilder()
    const selected = scenarios.slice(0, 5)
    const replacement = scenarios[5]
    await selectScenarios(user, selected)

    const blockedButton = screen.getByRole('button', { name: `${replacement.title}. ${replacement.category}` })
    expect(blockedButton.disabled).toBe(true)
    expect(screen.getByText('Выбрано: 5 из 5')).toBeTruthy()

    const removed = selected[2]
    const removedButton = screen.getByRole('button', { name: `${removed.title}. ${removed.category}` })
    expect(removedButton.getAttribute('aria-pressed')).toBe('true')
    await user.click(removedButton)
    expect(screen.getByText('Выбрано: 4 из 5')).toBeTruthy()
    expect(blockedButton.disabled).toBe(false)
    await user.click(blockedButton)

    expect(screen.getByText('Выбрано: 5 из 5')).toBeTruthy()
    expect(removedButton.getAttribute('aria-pressed')).toBe('false')
    expect(blockedButton.getAttribute('aria-pressed')).toBe('true')
  })

  it('сохраняет порядок выбора ID в абсолютной ссылке для текущего пути приложения', async () => {
    const user = userEvent.setup()
    renderBuilder()
    const ordered = [scenarios[4], scenarios[1], scenarios[3], scenarios[0], scenarios[2]]
    await selectScenarios(user, ordered)
    await user.click(screen.getByRole('button', { name: 'Получить ссылку' }))

    const linkInput = screen.getByRole('textbox', { name: 'Скопируйте ссылку или отправьте её другу' })
    const generated = new URL(linkInput.value)
    expect(generated.origin).toBe(window.location.origin)
    expect(generated.pathname).toBe('/ne-popadis/')
    expect(generated.searchParams.get('friend').split(',')).toEqual(ordered.map((scenario) => scenario.id))
    expect(generated.href).toMatch(/^https?:\/\//)
  })

  it('использует корневой путь локальной разработки, если приложение открыто на /', async () => {
    window.history.replaceState({}, '', '/')
    const user = userEvent.setup()
    renderBuilder()
    await selectScenarios(user, scenarios.slice(0, 5))
    await user.click(screen.getByRole('button', { name: 'Получить ссылку' }))

    const generated = new URL(screen.getByRole('textbox', { name: 'Скопируйте ссылку или отправьте её другу' }).value)
    expect(generated.origin).toBe(window.location.origin)
    expect(generated.pathname).toBe('/')
    expect(generated.searchParams.get('friend').split(',')).toEqual(scenarios.slice(0, 5).map((scenario) => scenario.id))
  })

  it('сбрасывает созданную ссылку, если меняется выбранный набор', async () => {
    const user = userEvent.setup()
    renderBuilder()
    const selected = scenarios.slice(0, 5)
    await selectScenarios(user, selected)
    await user.click(screen.getByRole('button', { name: 'Получить ссылку' }))
    expect(screen.getByRole('region', { name: 'Ссылка для друга' })).toBeTruthy()

    await user.click(screen.getByRole('button', { name: `${selected[0].title}. ${selected[0].category}` }))
    expect(screen.queryByRole('region', { name: 'Ссылка для друга' })).toBeNull()
    expect(screen.getByText('Выбрано: 4 из 5')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Получить ссылку' }).disabled).toBe(true)
  })

  it('показывает успех копирования только после успешного завершения clipboard API', async () => {
    const user = userEvent.setup()
    let finishCopy
    const writeText = vi.fn(() => new Promise((resolve) => { finishCopy = resolve }))
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    renderBuilder()
    await selectScenarios(user, scenarios.slice(0, 5))
    await user.click(screen.getByRole('button', { name: 'Получить ссылку' }))
    await user.click(screen.getByRole('button', { name: 'Скопировать' }))

    expect(writeText).toHaveBeenCalledWith(screen.getByRole('textbox', { name: 'Скопируйте ссылку или отправьте её другу' }).value)
    expect(screen.queryByRole('status')).toBeNull()
    finishCopy()
    expect((await screen.findByRole('status')).textContent).toBe('Ссылка скопирована.')
  })

  it('сообщает об отказе clipboard API и не утверждает, что ссылка скопирована', async () => {
    const user = userEvent.setup()
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } })
    renderBuilder()
    await selectScenarios(user, scenarios.slice(0, 5))
    await user.click(screen.getByRole('button', { name: 'Получить ссылку' }))
    await user.click(screen.getByRole('button', { name: 'Скопировать' }))

    const status = await screen.findByRole('status')
    expect(status.textContent).toMatch(/не удалось скопировать/i)
    expect(status.textContent).not.toMatch(/ссылка скопирована\./i)
    expect(within(screen.getByRole('region', { name: 'Ссылка для друга' })).getByRole('textbox').value).toMatch(/^https?:\/\//)
  })
})
