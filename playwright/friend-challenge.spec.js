import { test, expect } from '@playwright/test'
import scenarios from '../src/data/scenarios.json' with { type: 'json' }
import { createFriendChallengeUrl } from '../src/game/friendChallenge.js'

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

test('a guest can complete a linked five-situation challenge without creating a profile', async ({ browser }, testInfo) => {
  test.setTimeout(90_000)
  const selectedScenarios = scenarios.slice(0, 5)
  const selectedIds = selectedScenarios.map((scenario) => scenario.id)
  const appUrl = new URL(testInfo.project.use.baseURL)
  const challengeUrl = createFriendChallengeUrl(selectedIds, scenarios, appUrl.origin, appUrl.pathname)
  expect(challengeUrl).toBeTruthy()
  const parsedUrl = new URL(challengeUrl)
  expect(parsedUrl.searchParams.get('friend').split(',')).toEqual(selectedIds)

  const guestContext = await browser.newContext()
  const guestPage = await guestContext.newPage()
  const guestErrors = []
  let stage = 'opening invitation'
  guestPage.on('pageerror', (error) => guestErrors.push(error.message))

  try {
    await guestPage.goto(challengeUrl)
    await expect(guestPage.getByRole('heading', { name: 'Проверьте, как вы распознаёте мошенничество' })).toBeVisible()
    expect(await guestPage.evaluate((key) => localStorage.getItem(key), profileListKey)).toBeNull()
    expect(await guestPage.evaluate((key) => localStorage.getItem(key), activeProfileKey)).toBeNull()
    await expect(guestPage.getByRole('heading', { name: 'Войти' })).toHaveCount(0)
    expect(await guestPage.evaluate(() => Object.keys(localStorage).some((key) => key.startsWith('nepopadis.v2.')))).toBe(false)
    stage = 'starting first situation'
    await guestPage.getByRole('button', { name: 'Начать тест', exact: true }).click()

    const guestStorageKey = `${friendKeyPrefix}${selectedIds.join('.')}`
    const firstScenario = selectedScenarios[0]
    await expect(guestPage.getByText(firstScenario.title, { exact: true })).toBeVisible()
    await expect(guestPage.getByText('Ситуация 1 из 5', { exact: true })).toBeVisible()
    stage = 'answering situation 1 of 5'
    await revealUntilAnswers(guestPage)
    await chooseCorrectActionAndFlag(guestPage, firstScenario)
    await guestPage.getByRole('button', { name: 'Проверить', exact: true }).click()
    await expect(guestPage.getByRole('region', { name: 'Результат выбранного действия' })).toBeVisible()
    await expect(guestPage.getByRole('heading', { name: '+20 очков' })).toBeVisible()
    const checkedBeforeReload = await guestPage.evaluate((key) => JSON.parse(localStorage.getItem(key)), guestStorageKey)
    expect(checkedBeforeReload.session.items[0].checked).toBe(true)
    expect(checkedBeforeReload.session.items[0].scenarioId).toBe(selectedIds[0])
    expect(checkedBeforeReload.session.score).toBe(20)

    stage = 'restoring checked result for situation 1'
    await guestPage.reload()
    await expect(guestPage.getByRole('region', { name: 'Результат выбранного действия' })).toBeVisible()
    await expect(guestPage.getByRole('heading', { name: '+20 очков' })).toBeVisible()
    await expect(guestPage.getByRole('button', { name: 'Проверить', exact: true })).toHaveCount(0)
    const checkedAfterReload = await guestPage.evaluate((key) => JSON.parse(localStorage.getItem(key)), guestStorageKey)
    expect(checkedAfterReload).toEqual(checkedBeforeReload)

    for (let index = 1; index < selectedScenarios.length; index += 1) {
      await expect(guestPage.getByText(`Ситуация ${index} из 5`, { exact: true })).toBeVisible()
      stage = `advancing from situation ${index} to ${index + 1}`
      await guestPage.getByRole('button', { name: 'Следующий сценарий', exact: true }).click()
      const scenario = selectedScenarios[index]
      await expect(guestPage.getByText(scenario.title, { exact: true })).toBeVisible()
      await expect(guestPage.getByText(`Ситуация ${index + 1} из 5`, { exact: true })).toBeVisible()
      stage = `answering situation ${index + 1} of 5`
      await revealUntilAnswers(guestPage)
      await chooseCorrectActionAndFlag(guestPage, scenario)
      await guestPage.getByRole('button', { name: 'Проверить', exact: true }).click()
      await expect(guestPage.getByRole('region', { name: 'Результат выбранного действия' })).toBeVisible()
      await expect(guestPage.getByRole('heading', { name: '+20 очков' })).toBeVisible()
      const completedItem = await guestPage.evaluate(({ key, itemIndex }) => JSON.parse(localStorage.getItem(key)).session.items[itemIndex], { key: guestStorageKey, itemIndex: index })
      expect(completedItem.scenarioId).toBe(selectedIds[index])
      expect(completedItem.checked).toBe(true)
      expect(completedItem.result.points).toBe(20)
    }

    stage = 'opening the final summary after situation 5'
    await expect(guestPage.getByText('Ситуация 5 из 5', { exact: true })).toBeVisible()
    await guestPage.getByRole('button', { name: 'К итогу раунда', exact: true }).click()
    stage = 'checking final guest score'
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
    expect(guestErrors).toEqual([])
  } catch (error) {
    const guestScreenshotPath = testInfo.outputPath('friend-guest-failure.png')
    await guestPage.screenshot({ path: guestScreenshotPath, fullPage: true }).catch(() => {})
    await testInfo.attach('friend-guest-screenshot', { path: guestScreenshotPath, contentType: 'image/png' }).catch(() => {})
    const diagnostics = {
      stage,
      pathname: new URL(guestPage.url()).pathname,
      progress: await guestPage.locator('.round-progress-label').innerText().catch(() => null),
      headings: await guestPage.locator('main h1, main h2').allInnerTexts().catch(() => []),
      buttons: await guestPage.locator('main button').allInnerTexts().catch(() => []),
      pageErrors: guestErrors,
    }
    await testInfo.attach('friend-guest-stage.json', {
      body: Buffer.from(JSON.stringify(diagnostics, null, 2)),
      contentType: 'application/json',
    }).catch(() => {})
    throw error
  } finally {
    await guestContext.close()
  }
})
