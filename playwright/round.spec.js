import { test, expect } from '@playwright/test'
import scenarios from '../src/data/scenarios.json' with { type: 'json' }

test('new profile can complete a saved five-situation round', async ({ page }) => {
  const runtimeErrors = []
  page.on('pageerror', (error) => runtimeErrors.push(error.message))

  await page.goto('./')
  await expect(page.getByRole('heading', { name: 'Не попадись' })).toBeVisible()
  await page.getByRole('button', { name: 'Регистрация' }).click()
  await page.getByLabel('Имя профиля').fill(`Smoke ${Date.now()}`)
  await page.getByLabel('Пароль').fill('Smoke-test-2026!')
  await page.getByRole('button', { name: 'Создать профиль' }).click()
  await page.getByRole('button', { name: 'Начать раунд' }).click()

  for (let situation = 0; situation < 5; situation += 1) {
    await expect(page.getByText(`Ситуация ${situation + 1} из 5`)).toBeVisible()
    let revealSteps = 0
    while (!(await page.locator('.answer-block').count())) {
      await page.getByRole('button', { name: 'Продолжить' }).click()
      revealSteps += 1
      if (revealSteps > 30) throw new Error('Сценарий не показал варианты действий после 30 шагов раскрытия.')
    }

    const item = await page.evaluate(() => {
      const state = Object.entries(localStorage).map(([key, value]) => key.startsWith('nepopadis.v2.user.') ? JSON.parse(value) : null).find(Boolean)
      return state.activeSession.items[state.activeSession.index]
    })
    const scenario = scenarios.find((entry) => entry.id === item.scenarioId)
    expect(scenario).toBeTruthy()
    await page.locator('.option-button').first().click()

    const flaggedSegments = scenario.messages.flatMap((message) => [...(message.segments ?? []), ...(message.visuals ?? [])]).filter((segment) => segment.isRedFlag)
    if (flaggedSegments.length) {
      await page.locator(`[data-segment-id="${flaggedSegments[0].id}"]`).click()
      await expect(page.locator(`[data-segment-id="${flaggedSegments[0].id}"]`)).toHaveAttribute('aria-pressed', 'true')
    }
    await page.getByRole('button', { name: 'Проверить', exact: true }).click()
    await expect(page.getByRole('region', { name: 'Результат выбранного действия' })).toBeVisible()

    if (situation === 0) {
      const savedBeforeReload = await page.evaluate(() => Object.entries(localStorage).map(([key, value]) => key.startsWith('nepopadis.v2.user.') ? JSON.parse(value) : null).find(Boolean))
      const beforeEntry = savedBeforeReload.activeSession.items[savedBeforeReload.activeSession.index]
      await page.reload()
      await page.getByRole('button', { name: 'Продолжить раунд' }).click()
      await expect(page.getByRole('region', { name: 'Результат выбранного действия' })).toBeVisible()
      const savedAfterReload = await page.evaluate(() => Object.entries(localStorage).map(([key, value]) => key.startsWith('nepopadis.v2.user.') ? JSON.parse(value) : null).find(Boolean))
      expect(savedAfterReload.activeSession.items[savedAfterReload.activeSession.index]).toEqual(beforeEntry)
    }

    const next = page.getByRole('button', { name: /следующий сценарий|к итогу раунда/i })
    await next.click()
  }

  await expect(page.getByText('ВАШ РЕЗУЛЬТАТ')).toBeVisible()
  await expect(page.getByText(/правильных ответов из 5/i)).toBeVisible()
  expect(runtimeErrors).toEqual([])
})
