import { test, expect } from '@playwright/test'
import scenarios from '../src/data/scenarios.json' with { type: 'json' }

const email = process.env.E2E_SUPABASE_EMAIL?.trim()
const password = process.env.E2E_SUPABASE_PASSWORD

// Avoid storing Supabase auth request bodies or session headers in trace artifacts.
test.use({ trace: 'off' })

async function revealUntilAnswers(page) {
  for (let step = 0; step < 30; step += 1) {
    if (await page.locator('.answer-block').count()) return
    const continueButton = page.getByRole('button', { name: 'Продолжить', exact: true })
    if (!(await continueButton.count())) throw new Error('Варианты ответа не появились и кнопка раскрытия недоступна.')
    await continueButton.click()
  }
  throw new Error('Диалог не раскрылся до появления вариантов ответа за допустимое число шагов.')
}

function currentScenarioTitle(page) {
  return page.locator(
    '.scenario-shell .scenario-title-card h2, .scenario-shell .incoming-call-title, .review-message-block .review-scenario-title',
  ).first()
}

async function startOrResumeRound(page) {
  if (await page.locator('.summary-shell').count()) {
    await page.getByRole('button', { name: 'Сыграть еще', exact: true }).click()
    return
  }

  const startButton = page.getByRole('button', { name: /Начать раунд|Продолжить раунд/ })
  if (await startButton.count()) await startButton.click()
}

async function verifyReloadedReview(page, scenarioTitle, resultText) {
  await page.reload()
  await expect(page.getByRole('button', { name: 'Продолжить раунд', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Продолжить раунд', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Результат выбранного действия' })).toBeVisible()
  await expect(currentScenarioTitle(page)).toHaveText(scenarioTitle)
  await expect(page.getByRole('region', { name: 'Результат выбранного действия' })).toHaveText(resultText)
  await expect(page.getByRole('button', { name: 'Проверить', exact: true })).toHaveCount(0)
}

test('a dedicated Supabase account can complete and restore a full five-situation round', async ({ page }) => {
  test.skip(!email || !password, 'Set E2E_SUPABASE_EMAIL and E2E_SUPABASE_PASSWORD for a dedicated, disposable smoke account.')
  test.setTimeout(180_000)

  const runtimeErrors = []
  page.on('pageerror', (error) => runtimeErrors.push(error.message))

  await page.goto('./')
  await expect(page.getByRole('heading', { name: 'Войти', exact: true })).toBeVisible()
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Пароль').fill(password)
  await page.getByRole('button', { name: 'Войти', exact: true }).click()

  const displayNameInput = page.getByLabel('Имя профиля')
  await expect(displayNameInput.or(page.locator('.home-shell, .summary-shell'))).toBeVisible({ timeout: 45_000 })
  if (await displayNameInput.isVisible()) {
    await displayNameInput.fill('Playwright E2E')
    await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
  }

  await expect(page.locator('.home-shell, .summary-shell')).toHaveCount(1, { timeout: 45_000 })
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('nepopadis.v2.')))).toEqual([])

  let reloadVerified = false
  let perfectRoundCompleted = false
  for (let roundAttempt = 0; roundAttempt < 2; roundAttempt += 1) {
    if (roundAttempt === 0) {
      await startOrResumeRound(page)
    } else {
      await page.getByRole('button', { name: 'Сыграть еще', exact: true }).click()
    }

    for (let step = 0; step < 7; step += 1) {
      if (await page.locator('.summary-shell').count()) break

      const progressLabel = page.locator('.round-progress-label')
      await expect(progressLabel).toBeVisible()
      const progressText = await progressLabel.innerText()
      expect(progressText).toMatch(/^Ситуация [1-5] из 5$/)

      const titleLocator = currentScenarioTitle(page)
      await expect(titleLocator).toBeVisible()
      const title = (await titleLocator.innerText()).trim()
      const scenario = scenarios.find((item) => item.title === title)
      expect(scenario, `Visible scenario should exist in the shipped scenario bank: ${title}`).toBeTruthy()

      const resultRegion = page.getByRole('region', { name: 'Результат выбранного действия' })
      const alreadyReviewed = Boolean(await resultRegion.count())
      if (!alreadyReviewed) {
        const checkButton = page.getByRole('button', { name: 'Проверить', exact: true })
        if (!(await checkButton.count())) {
          await revealUntilAnswers(page)
          const answerBlock = page.locator('.answer-block')
          if (await answerBlock.count()) {
            const correctAction = scenario.options.find((option) => option.correct)
            expect(correctAction, `A correct action should exist for ${scenario.id}`).toBeTruthy()
            await page.getByRole('button', { name: correctAction.text, exact: true }).click()

            const redFlagIds = scenario.messages
              .flatMap((message) => [...(message.segments ?? []), ...(message.visuals ?? [])])
              .filter((segment) => segment.isRedFlag)
              .map((segment) => segment.id)
            for (const id of redFlagIds) {
              const flag = page.locator(`[data-segment-id="${id}"]`)
              await expect(flag).toBeVisible()
              if (await flag.getAttribute('aria-pressed') !== 'true') await flag.click()
              await expect(flag).toHaveAttribute('aria-pressed', 'true')
            }
          }
        }
        await page.getByRole('button', { name: 'Проверить', exact: true }).click()
      }

      await expect(resultRegion).toBeVisible()
      if (!alreadyReviewed) {
        await expect(page.getByRole('status').filter({ hasText: 'Игровой прогресс сохранён.' })).toBeVisible({ timeout: 30_000 })
      }

      if (!reloadVerified) {
        const resultText = await resultRegion.innerText()
        await verifyReloadedReview(page, title, resultText)
        reloadVerified = true
      }

      const nextButton = page.getByRole('button', { name: /Следующий сценарий|К итогу раунда/ })
      await expect(nextButton).toBeVisible()
      await nextButton.click()
    }

    await expect(page.locator('.summary-shell')).toBeVisible()
    if (/^100(?:\s|$)/.test((await page.locator('.summary-card .score').innerText()).trim())) {
      await expect(page.getByText('5 правильных ответов из 5', { exact: true })).toBeVisible()
      perfectRoundCompleted = true
      break
    }
  }

  expect(perfectRoundCompleted, 'The dedicated smoke account should complete a five-answer 100-point round.').toBe(true)
  expect(reloadVerified).toBe(true)
  expect(runtimeErrors).toEqual([])
})
