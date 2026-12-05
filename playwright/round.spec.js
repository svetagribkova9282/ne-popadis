import { test, expect } from '@playwright/test'

test('main entry uses one account screen and keeps personal gameplay closed until server saves are ready', async ({ page }) => {
  const runtimeErrors = []
  page.on('pageerror', (error) => runtimeErrors.push(error.message))

  await page.goto('./')
  await expect(page.getByRole('heading', { name: 'Не попадись' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Войти' })).toBeVisible()
  await expect(page.getByRole('button', { name: /локальн|учебн|supabase/i })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /начать раунд|продолжить раунд/i })).toHaveCount(0)

  const visibleText = await page.locator('body').innerText()
  expect(visibleText).not.toMatch(/SUPABASE AUTH|локальный профиль|учебный режим/i)
  expect(runtimeErrors).toEqual([])
})
