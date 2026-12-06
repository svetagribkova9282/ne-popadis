import { test, expect } from '@playwright/test'
import scenarios from '../src/data/scenarios.json' with { type: 'json' }
import { classifyAccountScreen } from './account-screen.js'

const email = process.env.E2E_SUPABASE_EMAIL
const password = process.env.E2E_SUPABASE_PASSWORD

// Avoid storing Supabase auth request bodies or session headers in trace artifacts.
test.use({ trace: 'off', screenshot: 'off' })

function redactDiagnosticText(value) {
  return value
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted email]')
    .replace(/\bBearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[redacted token]')
}

async function getFieldValidityFlags(locator, sourceValue) {
  if (!(await locator.count())) {
    return { found: false, nonEmpty: false, matchesTrim: false, sourceMatchesTrim: sourceValue === sourceValue.trim(), valid: false, typeMismatch: false, valueMissing: false }
  }

  return locator.evaluate((field, originalValue) => ({
    found: true,
    nonEmpty: field.value.length > 0,
    matchesTrim: field.value === field.value.trim(),
    sourceMatchesTrim: originalValue === originalValue.trim(),
    valid: field.validity.valid,
    typeMismatch: field.validity.typeMismatch,
    valueMissing: field.validity.valueMissing,
  }), sourceValue)
}

function assertFieldValidity(flags, label) {
  if (!flags.found) throw new Error(`Поле ${label} не найдено по доступной метке.`)
  if (label === 'Email' && !flags.sourceMatchesTrim) {
    throw new Error('В E2E_SUPABASE_EMAIL есть ведущие или конечные пробелы. Удалите их в Settings → Secrets and variables → Actions; тест не изменяет секрет автоматически.')
  }
  if (!flags.nonEmpty || flags.valueMissing) throw new Error(`Поле ${label} пустое; только булевы признаки: ${JSON.stringify(flags)}.`)
  if (flags.typeMismatch) throw new Error(`Поле ${label} имеет неподходящий формат (typeMismatch=true); только булевы признаки: ${JSON.stringify(flags)}.`)
  if (!flags.valid) throw new Error(`Поле ${label} не прошло HTML-валидацию по другой причине; только булевы признаки: ${JSON.stringify(flags)}.`)
}

async function inspectAccountScreen(page) {
  const isVisible = async (selector) => page.locator(selector).first().isVisible().catch(() => false)
  const visibleText = async (selector) => {
    if (!(await isVisible(selector))) return ''
    return redactDiagnosticText((await page.locator(selector).first().innerText().catch(() => '')).trim())
  }

  const mainClass = await page.locator('main').first().getAttribute('class').catch(() => '')
  const authError = await visibleText('.auth-shell .auth-error:visible')
  const saveError = await visibleText('.game-sync-banner[role="alert"]:visible')
  const home = await isVisible('.home-shell')
  const activeRound = home && await page.locator('.home-shell')
    .getByRole('button', { name: 'Продолжить раунд', exact: true })
    .isVisible().catch(() => false)
  const summary = await isVisible('.summary-shell')
  const scenario = await isVisible('.scenario-shell')
  const review = await isVisible('.review-shell')
  const needsDisplayName = await isVisible('#game-display-name')
  const authLoading = await visibleText('.auth-shell [role="status"]:visible')
  const authNotice = await visibleText('.auth-shell .auth-status:visible')
  const authForm = await isVisible('.auth-shell .auth-form')
  const submitLabel = authForm
    ? (await page.locator('.auth-shell .auth-form button[type="submit"]').innerText().catch(() => '')).trim()
    : ''

  return classifyAccountScreen({
    authError,
    saveError,
    home,
    activeRound,
    summary,
    scenario,
    review,
    needsDisplayName,
    authLoading,
    authNotice,
    authForm,
    submitLabel,
    unknownScreen: mainClass || 'no-main-screen',
  })
}

async function waitForAccountState(page, { allowDisplayName = true, onState = () => {}, authProbe } = {}) {
  const successfulStates = ['home', 'summary', 'scenario', 'review', ...(allowDisplayName ? ['needs-display-name'] : [])]
  let latestState = { kind: 'not-observed' }

  try {
    await expect.poll(async () => {
      if (authProbe) {
        authProbe.formSubmitSeen = await page.evaluate(() => window.__personalSmokeSubmitObserved === true).catch(() => false)
      }
      latestState = await inspectAccountScreen(page)
      onState(latestState)
      // The form can still be visible on the first poll immediately after
      // click(), before React has rendered the pending state. Treat it as
      // intermediate; only a confirmed game/authenticated state or an actual
      // visible error ends this wait.
      if (latestState.kind === 'error') return 'error'
      if (successfulStates.includes(latestState.kind)) return 'success'
      return 'pending'
    }, { timeout: 45_000 }).toMatch(/^(success|error)$/)
  } catch {
    if (latestState.kind === 'auth-form' || latestState.kind === 'auth-pending') {
      throw new Error(`Вход не завершился за отведённое время: форма авторизации осталась на экране без сообщения об ошибке (состояние: ${latestState.kind}, кнопка: ${latestState.message || 'не определена'}). ${describeAuthProbe(authProbe)}`)
    }
    throw new Error(`Не удалось дождаться подтверждённого входа или ошибки Auth за отведённое время (последнее состояние: ${JSON.stringify(latestState)}).`)
  }

  if (latestState.kind === 'error') {
    const authDetails = authProbe ? ` ${describeAuthProbe(authProbe)}` : ''
    throw new Error(`Вход или загрузка игрового состояния завершились ошибкой: ${latestState.message}.${authDetails}`)
  }
  return latestState
}

function inspectAuthTokenRequest(request) {
  try {
    const url = new URL(request.url())
    if (request.method() !== 'POST' || !url.pathname.endsWith('/auth/v1/token')) return null
    const grantType = url.searchParams.get('grant_type')
    return { grantType: grantType === 'password' ? 'password' : 'other' }
  } catch {
    return null
  }
}

function describeAuthProbe(probe) {
  if (probe && !probe.formSubmitSeen) return 'HTML-событие отправки формы не наблюдалось; проверьте браузерную валидацию и отправку кнопки.'
  if (probe?.tokenEndpointSeen && !probe.requestSeen) return 'POST на endpoint Supabase Auth обнаружен, но параметр grant_type=password отсутствует или отличается.'
  if (!probe?.requestSeen) return 'Запрос входа к Supabase Auth не наблюдался.'
  if (probe.requestFailed) return `Запрос входа завершился сетевой ошибкой: ${probe.requestFailed}.`
  if (probe.responseStatus === null) return 'Запрос входа наблюдался, но HTTP-ответ не получен.'
  return `Запрос входа получил HTTP ${probe.responseStatus}${probe.responseOk ? ' (успешный ответ)' : ' (ошибка ответа)'}, но экран не перешёл в ожидаемое состояние.`
}

async function waitForSaveConfirmation(page) {
  const saved = page.locator('.game-sync-banner[role="status"]')
    .getByText('Игровой прогресс сохранён.', { exact: true })
  const saveError = page.locator('.game-sync-banner[role="alert"]')

  // Only the sync banner reflects the server RPC result. Alerts in the review
  // content are part of the game UI and must not be mistaken for save errors.
  await expect(saved.or(saveError)).toBeVisible({ timeout: 30_000 })
  if (await saveError.isVisible()) {
    const message = redactDiagnosticText((await saveError.innerText()).trim())
    throw new Error(`Сервер не подтвердил сохранение игрового прогресса: ${message}`)
  }
  await expect(saved).toBeVisible()
}

async function attachSafeFailureDiagnostics(page, testInfo, stage, runtimeErrors, authProbe) {
  const feedback = await page.locator(
    '.auth-shell .auth-error, .auth-shell .auth-status, .game-sync-banner[role="alert"], .game-sync-banner[role="status"]',
  ).allInnerTexts().catch(() => [])
  const headings = await page.locator('main h1, main h2').allInnerTexts().catch(() => [])
  const shellClass = await page.locator('main').first().getAttribute('class').catch(() => null)
  const diagnostics = {
    stage,
    pathname: new URL(page.url()).pathname,
    screen: shellClass,
    headings: headings.map(redactDiagnosticText),
    messages: feedback.map(redactDiagnosticText),
    pageErrors: runtimeErrors.map(redactDiagnosticText),
    authRequest: {
      observed: authProbe.requestSeen,
      tokenEndpointObserved: authProbe.tokenEndpointSeen,
      grantType: authProbe.grantType,
      pageObserved: authProbe.pageRequestSeen,
      contextObserved: authProbe.contextRequestSeen,
      responseStatus: authProbe.responseStatus,
      responseOk: authProbe.responseOk,
      networkFailure: authProbe.requestFailed,
    },
    form: {
      submitEventObserved: authProbe.formSubmitSeen,
      email: authProbe.emailValidity,
      password: authProbe.passwordValidity,
    },
    failedScriptResources: authProbe.failedScriptResources,
  }

  for (const selector of ['#auth-email', '#auth-password', '#auth-password-confirmation', '#game-display-name']) {
    const input = page.locator(selector)
    if (await input.count()) await input.fill('').catch(() => {})
  }

  const screenshotPath = testInfo.outputPath('personal-smoke-failure.png')
  await page.screenshot({ path: screenshotPath, fullPage: true }).catch(() => {})
  await testInfo.attach('personal-smoke-failure', { path: screenshotPath, contentType: 'image/png' }).catch(() => {})
  await testInfo.attach('personal-smoke-stage.json', {
    body: Buffer.from(JSON.stringify(diagnostics, null, 2)),
    contentType: 'application/json',
  }).catch(() => {})
}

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

async function verifyReloadedReview(page, scenarioTitle) {
  const flagSelector = '.review-message-block [data-review-segment-id], .review-message-block .review-visual-cue'
  const beforeReloadFlags = await page.locator(flagSelector).evaluateAll((elements) => elements.map((element) => {
    const status = ['flag-found', 'flag-missed', 'flag-wrong'].find((name) => element.classList.contains(name)) ?? 'unclassified'
    const key = element.getAttribute('data-review-segment-id')
      ?? element.getAttribute('aria-label')
      ?? element.textContent
    return { key: key.normalize('NFC').replace(/\s+/g, ' ').trim(), status }
  }))
  expect(beforeReloadFlags.length, 'Разбор должен показывать статусы отмеченных или пропущенных фрагментов.').toBeGreaterThan(0)
  expect(beforeReloadFlags.some(({ status }) => status === 'flag-found'), 'Перед проверкой smoke должен отметить хотя бы один подозрительный фрагмент.').toBe(true)

  await page.reload()
  await expect(page.getByRole('button', { name: 'Продолжить раунд', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Продолжить раунд', exact: true }).click()
  const resultRegion = page.getByRole('region', { name: 'Результат выбранного действия' })
  await expect(resultRegion).toBeVisible()
  await expect(currentScenarioTitle(page)).toHaveText(scenarioTitle)
  await expect(resultRegion.getByText('Безопасный выбор', { exact: true })).toBeVisible()
  await expect(resultRegion.getByRole('heading', { name: '+20 очков', exact: true })).toBeVisible()
  const afterReloadFlags = await page.locator(flagSelector).evaluateAll((elements) => elements.map((element) => {
    const status = ['flag-found', 'flag-missed', 'flag-wrong'].find((name) => element.classList.contains(name)) ?? 'unclassified'
    const key = element.getAttribute('data-review-segment-id')
      ?? element.getAttribute('aria-label')
      ?? element.textContent
    return { key: key.normalize('NFC').replace(/\s+/g, ' ').trim(), status }
  }))
  expect(afterReloadFlags).toEqual(beforeReloadFlags)
  await expect(page.getByRole('button', { name: 'Проверить', exact: true })).toHaveCount(0)
}

test('a dedicated Supabase account can complete and restore a full five-situation round', async ({ page }, testInfo) => {
  test.skip(!email?.trim() || !password, 'Set E2E_SUPABASE_EMAIL and E2E_SUPABASE_PASSWORD for a dedicated, disposable smoke account.')
  test.setTimeout(180_000)

  const runtimeErrors = []
  const authProbe = {
    requestSeen: false,
    pageRequestSeen: false,
    contextRequestSeen: false,
    tokenEndpointSeen: false,
    grantType: null,
    responseStatus: null,
    responseOk: null,
    requestFailed: null,
    formSubmitSeen: false,
    emailValidity: null,
    passwordValidity: null,
    failedScriptResources: [],
  }
  page.on('pageerror', (error) => runtimeErrors.push(error.message))
  page.on('request', (request) => {
    const authRequest = inspectAuthTokenRequest(request)
    if (authRequest) {
      authProbe.tokenEndpointSeen = true
      authProbe.grantType = authRequest.grantType
    }
    if (authRequest?.grantType === 'password') {
      authProbe.requestSeen = true
      authProbe.pageRequestSeen = true
    }
  })
  page.context().on('request', (request) => {
    const authRequest = inspectAuthTokenRequest(request)
    if (authRequest) {
      authProbe.tokenEndpointSeen = true
      authProbe.grantType = authRequest.grantType
    }
    if (authRequest?.grantType === 'password') {
      authProbe.requestSeen = true
      authProbe.contextRequestSeen = true
    }
  })
  page.context().on('response', (response) => {
    if (inspectAuthTokenRequest(response.request())?.grantType !== 'password') return
    authProbe.responseStatus = response.status()
    authProbe.responseOk = response.ok()
  })
  page.context().on('requestfailed', (request) => {
    const authRequest = inspectAuthTokenRequest(request)
    if (authRequest?.grantType === 'password') {
      authProbe.requestFailed = redactDiagnosticText(request.failure()?.errorText || 'причина не указана')
    }
    if (request.resourceType() === 'script') {
      authProbe.failedScriptResources.push({ type: 'script', failure: redactDiagnosticText(request.failure()?.errorText || 'загрузка не завершена') })
    }
  })
  page.context().on('response', (response) => {
    if (response.request().resourceType() === 'script' && response.status() >= 400) {
      authProbe.failedScriptResources.push({ type: 'script', status: response.status() })
    }
  })
  let stage = 'opening application'
  let observedAccountState = 'not observed'

  try {
    stage = 'waiting for sign-in screen'
    await page.goto('./')
    await expect(page.getByRole('heading', { name: 'Войти', exact: true })).toBeVisible()
    const emailInput = page.getByLabel('Email')
    const passwordInput = page.getByLabel('Пароль')
    const submitButton = page.getByRole('button', { name: 'Войти', exact: true })
    await expect(emailInput).toHaveAttribute('type', 'email')
    await expect(passwordInput).toHaveAttribute('type', 'password')
    await emailInput.fill(email)
    await passwordInput.fill(password)
    authProbe.emailValidity = await getFieldValidityFlags(emailInput, email)
    authProbe.passwordValidity = await getFieldValidityFlags(passwordInput, password)
    assertFieldValidity(authProbe.emailValidity, 'Email')
    assertFieldValidity(authProbe.passwordValidity, 'Пароль')
    await page.locator('.auth-shell .auth-form').evaluate((form) => {
      window.__personalSmokeSubmitObserved = false
      form.addEventListener('submit', () => {
        window.__personalSmokeSubmitObserved = true
      }, { capture: true })
    })
    await expect(submitButton).toBeEnabled()
    stage = 'submitting sign-in form'
    await submitButton.click()

    stage = 'waiting for browser form submission'
    try {
      await expect.poll(
        () => page.evaluate(() => window.__personalSmokeSubmitObserved === true),
        { timeout: 5_000 },
      ).toBe(true)
      authProbe.formSubmitSeen = true
    } catch {
      throw new Error(`Кнопка «Войти» была нажата, но событие отправки формы не произошло. HTML-валидация: email ${JSON.stringify(authProbe.emailValidity)}, пароль ${JSON.stringify(authProbe.passwordValidity)}.`)
    }

    stage = 'waiting for Auth and account data'
    const accountState = await waitForAccountState(page, {
      authProbe,
      onState: (state) => {
        observedAccountState = JSON.stringify(state)
        stage = `waiting after sign-in: ${observedAccountState}`
      },
    })
    const displayNameInput = page.getByLabel('Имя профиля')
    if (accountState.kind === 'needs-display-name') {
      stage = 'creating initial game record'
      await displayNameInput.fill('Playwright E2E')
      await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
      stage = 'waiting for initial game record confirmation'
      await waitForAccountState(page, {
        allowDisplayName: false,
        onState: (state) => {
          observedAccountState = JSON.stringify(state)
          stage = `waiting after initial record submission: ${observedAccountState}`
        },
      })
    }

    stage = 'waiting for authenticated game screen'
    await expect(page.locator('.home-shell, .summary-shell, .scenario-shell, .review-shell')).toHaveCount(1, { timeout: 45_000 })
    expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('nepopadis.v2.')))).toEqual([])

    let reloadVerified = false
    let perfectRoundCompleted = false
    for (let roundAttempt = 0; roundAttempt < 2; roundAttempt += 1) {
      if (roundAttempt === 0) {
        stage = 'starting or resuming round'
        await startOrResumeRound(page)
      } else {
        stage = 'starting a clean round after an older incomplete/non-perfect round'
        await page.getByRole('button', { name: 'Сыграть еще', exact: true }).click()
      }

      for (let step = 0; step < 7; step += 1) {
        if (await page.locator('.summary-shell').count()) break

        const progressLabel = page.locator('.round-progress-label')
        await expect(progressLabel).toBeVisible()
        const progressText = await progressLabel.innerText()
        expect(progressText).toMatch(/^Ситуация [1-5] из 5$/)
        stage = `processing ${progressText}`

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
          stage = `waiting for server confirmation of ${progressText}`
          await waitForSaveConfirmation(page)
        }

        if (!reloadVerified && !alreadyReviewed) {
          stage = 'reloading and restoring a checked result'
          await verifyReloadedReview(page, title)
          reloadVerified = true
        }

        const nextButton = page.getByRole('button', { name: /Следующий сценарий|К итогу раунда/ })
        await expect(nextButton).toBeVisible()
        await nextButton.click()
      }

      stage = 'checking final round score'
      await expect(page.locator('.summary-shell')).toBeVisible()
      if (/^100(?:\s|$)/.test((await page.locator('.summary-card .score').innerText()).trim())) {
        await expect(page.getByText('5 правильных ответов из 5', { exact: true })).toBeVisible()
        if (reloadVerified) {
          perfectRoundCompleted = true
          break
        }
      }
    }

    expect(perfectRoundCompleted, 'The dedicated smoke account should complete a five-answer 100-point round.').toBe(true)
    expect(reloadVerified).toBe(true)
    expect(runtimeErrors).toEqual([])
  } catch (error) {
    await attachSafeFailureDiagnostics(page, testInfo, `${stage}; observed=${observedAccountState}`, runtimeErrors, authProbe)
    throw error
  }
})
