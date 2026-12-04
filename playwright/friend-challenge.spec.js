import { test, expect } from '@playwright/test'
import scenarios from '../src/data/scenarios.json' with { type: 'json' }

const profileListKey = 'nepopadis.v2.profiles'
const activeProfileKey = 'nepopadis.v2.activeProfileId'
const friendKeyPrefix = 'nepopadis.friendChallenge.v1.'

async function revealUntilAnswers(page) {
  for (let step = 0; step < 30; step += 1) {
    if (await page.locator('.answer-block').count()) return
    const continueButton = page.getByRole('button', { name: 'Продолжить', exact: true })
    if (!(await continueButton.count())) throw new Error('Варианты ответа не появились и кнопка раскрытия недоступна.')
    await continueButton.click()
  }
  throw new Error('Диалог не раскрылся до появления вариантов ответа за допустимое число шагов.')
}

async function chooseCorrectActionAndFlag(page, scenario) {
  const correct = scenario.options.find((option) => option.correct)
  expect(correct).toBeTruthy()
  await page.getByRole('button', { name: correct.text, exact: true }).click()

  const flaggedSegments = scenario.messages
    .flatMap((message) => [...(message.segments ?? []), ...(message.visuals ?? [])])
    .filter((segment) => segment.isRedFlag)
  if (flaggedSegments.length) {
    const flag = page.locator(`[data-segment-id="${flaggedSegments[0].id}"]`)
    await expect(flag).toBeVisible()
    await flag.click()
    await expect(flag).toHaveAttribute('aria-pressed', 'true')
  }
}

async function readProfileSnapshot(page) {
  return page.evaluate(() => Object.entries(localStorage)
    .filter(([key]) => key.startsWith('nepopadis.v2.'))
    .sort(([left], [right]) => left.localeCompare(right)))
}

test('a guest can complete a linked five-situation challenge without touching a profile', async ({ browser, page }, testInfo) => {
  test.setTimeout(90_000)
  const runtimeErrors = []
  page.on('pageerror', (error) => runtimeErrors.push(error.message))

  await page.goto('./')
  expect(await page.evaluate(() => localStorage.length)).toBe(0)
  await expect(page.getByRole('heading', { name: 'Не попадись' })).toBeVisible()
  await page.getByRole('button', { name: 'Регистрация', exact: true }).click()
  await page.getByLabel('Имя профиля').fill(`Friend smoke ${Date.now()}`)
  await page.getByLabel('Пароль').fill('Friend-smoke-2026!')
  await page.getByRole('button', { name: 'Создать профиль', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Начать раунд', exact: true })).toBeVisible()

  // Save one checked ordinary item first, so the guest run can be compared against real profile progress.
  await page.getByRole('button', { name: 'Начать раунд', exact: true }).click()
  const ordinaryState = await page.evaluate(() => Object.entries(localStorage)
    .map(([key, value]) => key.startsWith('nepopadis.v2.user.') ? { key, state: JSON.parse(value) } : null)
    .find(Boolean))
  const ordinaryScenario = scenarios.find((scenario) => scenario.id === ordinaryState.state.activeSession.items[0].scenarioId)
  expect(ordinaryScenario).toBeTruthy()
  await revealUntilAnswers(page)
  await chooseCorrectActionAndFlag(page, ordinaryScenario)
  await page.getByRole('button', { name: 'Проверить', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Результат выбранного действия' })).toBeVisible()
  await page.getByRole('button', { name: 'Следующий сценарий', exact: true }).click()
  await page.goto('./')
  await expect(page.getByRole('button', { name: 'Продолжить раунд', exact: true })).toBeVisible()
  const ordinaryBefore = await readProfileSnapshot(page)
  const storedOrdinaryState = JSON.parse(ordinaryBefore.find(([key]) => key === ordinaryState.key)[1])
  expect(storedOrdinaryState.activeSession.index).toBe(1)
  expect(storedOrdinaryState.activeSession.items[0].checked).toBe(true)

  await page.getByRole('region', { name: 'Тест для друга' }).getByRole('button').click()
  await expect(page.getByRole('heading', { name: 'Составьте тест для друга' })).toBeVisible()
  const selectedScenarios = scenarios.slice(0, 5)
  const selectedIds = selectedScenarios.map((scenario) => scenario.id)
  for (const scenario of selectedScenarios) {
    await page.getByRole('button', { name: `${scenario.title}. ${scenario.category}`, exact: true }).click()
  }
  await expect(page.getByText('Выбрано: 5 из 5')).toBeVisible()
  await page.getByRole('button', { name: 'Получить ссылку', exact: true }).click()
  const linkInput = page.getByRole('textbox', { name: 'Скопируйте ссылку или отправьте её другу' })
  const challengeUrl = await linkInput.inputValue()
  const parsedUrl = new URL(challengeUrl)
  expect(parsedUrl.searchParams.get('friend').split(',')).toEqual(selectedIds)
  expect(parsedUrl.origin).toBe(new URL(testInfo.project.use.baseURL).origin)
  expect(parsedUrl.pathname).toBe(new URL(testInfo.project.use.baseURL).pathname)

  const guestContext = await browser.newContext()
  const guestPage = await guestContext.newPage()
  const guestErrors = []
  guestPage.on('pageerror', (error) => guestErrors.push(error.message))

  try {
    await guestPage.goto(challengeUrl)
    await expect(guestPage.getByRole('heading', { name: 'Проверьте, как вы распознаёте мошенничество' })).toBeVisible()
    expect(await guestPage.evaluate((key) => localStorage.getItem(key), profileListKey)).toBeNull()
    expect(await guestPage.evaluate((key) => localStorage.getItem(key), activeProfileKey)).toBeNull()
    await expect(guestPage.getByRole('heading', { name: 'Войти в профиль' })).toHaveCount(0)
    await guestPage.getByRole('button', { name: 'Начать тест', exact: true }).click()

    const guestStorageKey = `${friendKeyPrefix}${selectedIds.join('.')}`
    const firstScenario = selectedScenarios[0]
    await expect(guestPage.getByText(firstScenario.title, { exact: true })).toBeVisible()
    await expect(guestPage.getByText('Ситуация 1 из 5', { exact: true })).toBeVisible()
    await revealUntilAnswers(guestPage)
    await chooseCorrectActionAndFlag(guestPage, firstScenario)
    await guestPage.getByRole('button', { name: 'Проверить', exact: true }).click()
    await expect(guestPage.getByRole('region', { name: 'Результат выбранного действия' })).toBeVisible()
    await expect(guestPage.getByRole('heading', { name: '+20 очков' })).toBeVisible()
    const checkedBeforeReload = await guestPage.evaluate((key) => JSON.parse(localStorage.getItem(key)), guestStorageKey)
    expect(checkedBeforeReload.session.items[0].checked).toBe(true)
    expect(checkedBeforeReload.session.items[0].scenarioId).toBe(selectedIds[0])
    expect(checkedBeforeReload.session.score).toBe(20)

    await guestPage.reload()
    await expect(guestPage.getByRole('region', { name: 'Результат выбранного действия' })).toBeVisible()
    await expect(guestPage.getByRole('heading', { name: '+20 очков' })).toBeVisible()
    await expect(guestPage.getByRole('button', { name: 'Проверить', exact: true })).toHaveCount(0)
    const checkedAfterReload = await guestPage.evaluate((key) => JSON.parse(localStorage.getItem(key)), guestStorageKey)
    expect(checkedAfterReload).toEqual(checkedBeforeReload)

    for (let index = 1; index < selectedScenarios.length; index += 1) {
      if (index === 1) await guestPage.getByRole('button', { name: 'Следующий сценарий', exact: true }).click()
      const scenario = selectedScenarios[index]
      await expect(guestPage.getByText(scenario.title, { exact: true })).toBeVisible()
      await expect(guestPage.getByText(`Ситуация ${index + 1} из 5`, { exact: true })).toBeVisible()
      await revealUntilAnswers(guestPage)
      await chooseCorrectActionAndFlag(guestPage, scenario)
      await guestPage.getByRole('button', { name: 'Проверить', exact: true }).click()
      await expect(guestPage.getByRole('region', { name: 'Результат выбранного действия' })).toBeVisible()
      await expect(guestPage.getByRole('heading', { name: '+20 очков' })).toBeVisible()
      const completedItem = await guestPage.evaluate(({ key, itemIndex }) => JSON.parse(localStorage.getItem(key)).session.items[itemIndex], { key: guestStorageKey, itemIndex: index })
      expect(completedItem.scenarioId).toBe(selectedIds[index])
      expect(completedItem.checked).toBe(true)
      expect(completedItem.result.points).toBe(20)
      await guestPage.getByRole('button', { name: index === 4 ? 'К итогу раунда' : 'Следующий сценарий', exact: true }).click()
    }

    await expect(guestPage.getByText('ВАШ РЕЗУЛЬТАТ', { exact: true })).toBeVisible()
    await expect(guestPage.locator('.friend-summary-shell .score')).toContainText('100')
    await expect(guestPage.getByText('5 правильных ответов из 5', { exact: true })).toBeVisible()
    const finalSession = await guestPage.evaluate((key) => JSON.parse(localStorage.getItem(key)), guestStorageKey)
    expect(finalSession.scenarioIds).toEqual(selectedIds)
    expect(finalSession.session.index).toBe(5)
    expect(finalSession.session.score).toBe(100)
    expect(finalSession.session.items.every((item) => item.checked && item.result.points === 20)).toBe(true)
    expect(await guestPage.evaluate((key) => localStorage.getItem(key), profileListKey)).toBeNull()
    expect(await guestPage.evaluate((key) => localStorage.getItem(key), activeProfileKey)).toBeNull()
    expect(await guestPage.evaluate(() => Object.keys(localStorage).some((key) => key.startsWith('nepopadis.v2.user.')))).toBe(false)
    expect(await readProfileSnapshot(page)).toEqual(ordinaryBefore)
    expect(runtimeErrors).toEqual([])
    expect(guestErrors).toEqual([])

  } catch (error) {
    const guestScreenshotPath = testInfo.outputPath('friend-guest-failure.png')
    await guestPage.screenshot({ path: guestScreenshotPath, fullPage: true }).catch(() => {})
    await testInfo.attach('friend-guest-screenshot', { path: guestScreenshotPath, contentType: 'image/png' }).catch(() => {})
    throw error
  } finally {
    await guestContext.close()
  }
})
