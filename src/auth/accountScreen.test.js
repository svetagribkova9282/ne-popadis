import { describe, expect, it } from 'vitest'
import { classifyAccountScreen } from '../../playwright/account-screen.js'

describe('personal smoke account screen classification', () => {
  it('recognizes the home screen despite an informational alert', () => {
    expect(classifyAccountScreen({ home: true, activeRound: true, globalAlert: 'Ошибок пока нет' })).toEqual({
      kind: 'home',
      detail: 'active-round-available',
    })
  })

  it('recognizes an Auth error only when supplied from the Auth interface', () => {
    expect(classifyAccountScreen({ authError: 'Не удалось войти', authForm: true })).toMatchObject({
      kind: 'error',
      message: 'Не удалось войти',
      source: 'auth',
    })
  })

  it('recognizes a server save error while the game review remains visible', () => {
    expect(classifyAccountScreen({ saveError: 'Сервер не подтвердил сохранение', review: true })).toMatchObject({
      kind: 'error',
      message: 'Сервер не подтвердил сохранение',
      source: 'save',
    })
  })

  it('keeps a review screen when it contains an ordinary game alert', () => {
    expect(classifyAccountScreen({ review: true, globalAlert: 'Этот вариант может быть опасен' })).toEqual({ kind: 'review' })
  })

  it('classifies Auth session restoration as loading, not an error', () => {
    expect(classifyAccountScreen({ authLoading: 'Восстанавливаем сессию…' })).toEqual({
      kind: 'loading',
      message: 'Восстанавливаем сессию…',
    })
  })
})
