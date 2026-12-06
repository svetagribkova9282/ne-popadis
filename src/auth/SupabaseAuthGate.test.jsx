// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { getFriendlyAuthError, SupabaseAuthGate } from './SupabaseAuthGate.jsx'
import { registerEarlyRecoveryObserver } from './supabaseClient.js'
import { createInitialState } from '../game/game.js'

const session = { access_token: 'test-access-token', refresh_token: 'test-refresh-token', user: { id: 'auth-user-1', email: 'player@example.test', user_metadata: { display_name: 'Игрок 1' } } }
const userTwoSession = { ...session, user: { id: 'auth-user-2', email: 'second@example.test', user_metadata: { display_name: 'Игрок 2' } } }

function rowFor(user = session.user, name = user.user_metadata?.display_name || 'Игрок') {
  return {
    user_id: user.id,
    display_name: name,
    state_version: 1,
    revision: 3,
    game_state: createInitialState({ id: user.id, name }),
    created_at: '2026-12-05T00:00:00.000Z',
    updated_at: '2026-12-05T00:00:00.000Z',
  }
}

function createMockClient(initialSession = null, options = {}) {
  const authListeners = new Set()
  let storedRow = options.row ?? null
  let insertPayload = null
  const auth = {
    getSession: vi.fn(async () => ({ data: { session: initialSession }, error: null })),
    onAuthStateChange: vi.fn((listener) => {
      authListeners.add(listener)
      return { data: { subscription: { unsubscribe: vi.fn(() => authListeners.delete(listener)) } } }
    }),
    signUp: vi.fn(async () => ({ data: { user: session.user, session: null }, error: null })),
    signInWithPassword: vi.fn(async () => {
      for (const listener of authListeners) listener('SIGNED_IN', session)
      return { data: { user: session.user, session }, error: null }
    }),
    signOut: vi.fn(async () => {
      for (const listener of authListeners) listener('SIGNED_OUT', null)
      return { error: null }
    }),
    resetPasswordForEmail: vi.fn(async () => ({ data: {}, error: null })),
    updateUser: vi.fn(async () => {
      for (const listener of authListeners) listener('USER_UPDATED', session)
      return { data: { user: session.user }, error: null }
    }),
    emit(event, nextSession) {
      for (const listener of authListeners) listener(event, nextSession)
    },
  }
  const client = {
    auth,
    from: vi.fn((table) => {
      expect(table).toBe('user_game_data')
      const builder = {
        select: vi.fn(() => builder),
        eq: vi.fn((column, value) => {
          expect(column).toBe('user_id')
          expect(value).toBeTruthy()
          return builder
        }),
        maybeSingle: vi.fn(async () => ({ data: storedRow, error: options.selectError ?? null })),
        insert: vi.fn((payload) => {
          insertPayload = payload
          const insertion = {
            select: vi.fn(() => insertion),
            single: vi.fn(async () => {
              if (options.insertError) return { data: null, error: options.insertError }
              storedRow = { ...payload, revision: 0, created_at: null, updated_at: null }
              return { data: storedRow, error: null }
            }),
          }
          return insertion
        }),
      }
      return builder
    }),
    rpc: vi.fn(async (_name, args) => {
      if (options.rpcError) return { data: null, error: options.rpcError }
      if (options.conflict) {
        if (options.remoteRow) storedRow = options.remoteRow
        return { data: [{ saved: false, revision: null }], error: null }
      }
      storedRow = { ...storedRow, game_state: args.p_game_state, revision: storedRow.revision + 1 }
      return { data: [{ saved: true, revision: storedRow.revision, updated_at: '2026-12-05T01:00:00.000Z' }], error: null }
    }),
  }
  return {
    ...client,
    get storedRow() { return storedRow },
    get insertPayload() { return insertPayload },
    setStoredRow(value) { storedRow = value },
  }
}

function renderGate(client, configError = '') {
  return render(<SupabaseAuthGate client={client} configError={configError}>
    {({ user, record, persistState, onSignOut: propsOnSignOut }) => <section>
      <div data-testid="personal-game">Игра профиля {record.display_name} ревизия {record.revision}</div>
      <button type="button" onClick={() => persistState(record.game_state)}>Сохранить действие</button>
      <span>{user.id}</span>
      <button type="button" onClick={propsOnSignOut}>Выйти</button>
    </section>}
  </SupabaseAuthGate>)
}

async function openRegistration(user) {
  await screen.findByRole('heading', { name: 'Войти' })
  await user.click(screen.getByRole('button', { name: 'Создать профиль' }))
  await screen.findByRole('heading', { name: 'Создать профиль' })
}

afterEach(() => {
  cleanup()
  window.history.replaceState({}, '', '/')
  localStorage.clear()
  sessionStorage.clear()
})

function setAuthUrl(path) {
  window.history.replaceState({}, '', path)
}

describe('Supabase authentication and server game storage', () => {
  it('loads the authenticated row before rendering personal gameplay and creates a missing row at revision zero', async () => {
    const client = createMockClient(session)
    renderGate(client)

    expect((await screen.findByTestId('personal-game')).textContent).toContain('Игрок 1 ревизия 0')
    expect(client.from).toHaveBeenCalledWith('user_game_data')
    expect(client.storedRow).toMatchObject({ user_id: session.user.id, display_name: 'Игрок 1', revision: 0 })
    expect(client.insertPayload.game_state).toEqual(createInitialState({ id: session.user.id, name: 'Игрок 1' }))
  })

  it('loads an existing saved row without inserting a second row', async () => {
    const client = createMockClient(session, { row: rowFor() })
    renderGate(client)
    expect((await screen.findByTestId('personal-game')).textContent).toContain('Игрок 1 ревизия 3')
    expect(client.storedRow.revision).toBe(3)
  })

  it('asks for a name and creates initial state only after the user confirms it', async () => {
    const user = userEvent.setup()
    const namelessSession = { ...session, user: { ...session.user, id: 'nameless', user_metadata: {} } }
    const client = createMockClient(namelessSession)
    renderGate(client)

    expect(await screen.findByRole('heading', { name: 'Как к вам обращаться?' })).toBeTruthy()
    expect(client.storedRow).toBeNull()
    await user.type(screen.getByLabelText('Имя профиля'), 'Имя из формы')
    await user.click(screen.getByRole('button', { name: 'Продолжить' }))
    expect((await screen.findByTestId('personal-game')).textContent).toContain('Имя из формы ревизия 0')
  })

  it('keeps the existing local profile storage untouched while using the cloud row', async () => {
    const oldData = '{"completedRounds":["must stay"]}'
    localStorage.setItem('nepopadis.v2.user.old-profile.state', oldData)
    const client = createMockClient(session)
    renderGate(client)
    expect(await screen.findByTestId('personal-game')).toBeTruthy()
    expect(localStorage.getItem('nepopadis.v2.user.old-profile.state')).toBe(oldData)
  })

  it('writes state only through the revision-checked RPC and updates acknowledged revision', async () => {
    const user = userEvent.setup()
    const client = createMockClient(session, { row: rowFor() })
    renderGate(client)
    await user.click(await screen.findByRole('button', { name: 'Сохранить действие' }))
    expect((await screen.findByTestId('personal-game')).textContent).toContain('ревизия 4')
    expect(client.rpc).toHaveBeenCalledWith('save_user_game_data', expect.objectContaining({ p_expected_revision: 3 }))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('keeps a failed save in the tab and retries it without changing revision until acknowledged', async () => {
    const user = userEvent.setup()
    const client = createMockClient(session, { row: rowFor(), rpcError: new TypeError('Load failed') })
    renderGate(client)
    await user.click(await screen.findByRole('button', { name: 'Сохранить действие' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/остались в этой вкладке/)
    expect(client.storedRow.revision).toBe(3)
    client.rpc.mockImplementation(async (_name, args) => {
      client.setStoredRow({ ...client.storedRow, game_state: args.p_game_state, revision: client.storedRow.revision + 1 })
      return { data: [{ saved: true, revision: client.storedRow.revision, updated_at: null }], error: null }
    })
    await user.click(screen.getByRole('button', { name: 'Повторить сохранение' }))
    await waitFor(() => expect(screen.getByTestId('personal-game').textContent).toContain('ревизия 4'))
    expect(client.rpc).toHaveBeenCalledTimes(2)
  })

  it('does not silently overwrite a revision conflict and offers explicit resolution', async () => {
    const user = userEvent.setup()
    const remote = rowFor(session.user, 'Свежее с другого устройства')
    remote.revision = 8
    const client = createMockClient(session, { row: rowFor(), conflict: true, remoteRow: remote })
    renderGate(client)
    await user.click(await screen.findByRole('button', { name: 'Сохранить действие' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/изменилось в другом браузере/)
    expect(screen.getByTestId('personal-game').textContent).toContain('Игрок 1 ревизия 3')
    expect(client.rpc).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole('button', { name: 'Загрузить версию с сервера' }))
    expect((await screen.findByTestId('personal-game')).textContent).toContain('Свежее с другого устройства ревизия 8')
    expect(client.rpc).toHaveBeenCalledTimes(1)
  })

  it('switches account state without showing the previous account data', async () => {
    const client = createMockClient(session, { row: rowFor() })
    renderGate(client)
    expect((await screen.findByTestId('personal-game')).textContent).toContain('Игрок 1')
    client.setStoredRow(rowFor(userTwoSession.user, 'Игрок 2'))
    client.auth.emit('SIGNED_IN', userTwoSession)
    expect(await screen.findByText('auth-user-2')).toBeTruthy()
    expect(screen.getByTestId('personal-game').textContent).toContain('Игрок 2 ревизия 3')
  })

  it('does not let a late save response from the previous account affect the new session', async () => {
    const user = userEvent.setup()
    const client = createMockClient(session, { row: rowFor() })
    let finishOldSave
    client.rpc.mockImplementation(() => new Promise((resolve) => { finishOldSave = resolve }))
    renderGate(client)
    await user.click(await screen.findByRole('button', { name: 'Сохранить действие' }))
    await waitFor(() => expect(client.rpc).toHaveBeenCalledOnce())

    client.setStoredRow(rowFor(userTwoSession.user, 'Игрок 2'))
    client.auth.emit('SIGNED_IN', userTwoSession)
    expect(await screen.findByText('auth-user-2')).toBeTruthy()
    finishOldSave({ data: null, error: new TypeError('Load failed') })
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    expect(screen.getByTestId('personal-game').textContent).toContain('Игрок 2 ревизия 3')
  })

  it('warns before signing out while a save is not confirmed', async () => {
    const user = userEvent.setup()
    const client = createMockClient(session, { row: rowFor(), rpcError: new TypeError('Load failed') })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderGate(client)
    await user.click(await screen.findByRole('button', { name: 'Сохранить действие' }))
    await screen.findByRole('alert')
    await user.click(screen.getByRole('button', { name: 'Выйти' }))
    expect(confirm).toHaveBeenCalledOnce()
    expect(client.auth.signOut).not.toHaveBeenCalled()
    expect(screen.getByTestId('personal-game')).toBeTruthy()
    confirm.mockRestore()
  })

  it('clears authenticated gameplay on sign out', async () => {
    const client = createMockClient(session, { row: rowFor() })
    renderGate(client)
    expect(await screen.findByTestId('personal-game')).toBeTruthy()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Выйти' }))
    expect(await screen.findByRole('heading', { name: 'Войти' })).toBeTruthy()
    expect(screen.queryByTestId('personal-game')).toBeNull()
  })

  it('registers with display name and matching password confirmation', async () => {
    const user = userEvent.setup()
    const client = createMockClient()
    renderGate(client)
    await openRegistration(user)
    await user.type(screen.getByLabelText('Имя профиля'), 'Анна Смирнова')
    await user.type(screen.getByLabelText('Email'), 'new-player@example.test')
    await user.type(screen.getByLabelText('Пароль'), 'Strong-test-password-2026')
    await user.type(screen.getByLabelText('Повторите пароль'), 'Strong-test-password-2026')
    await user.click(screen.getByRole('button', { name: 'Создать аккаунт' }))
    expect((await screen.findByRole('status')).textContent).toMatch(/Проверьте почту и подтвердите адрес/)
    expect(client.auth.signUp).toHaveBeenCalledWith(expect.objectContaining({ email: 'new-player@example.test', options: expect.objectContaining({ data: { display_name: 'Анна Смирнова' } }) }))
    expect(screen.queryByTestId('personal-game')).toBeNull()
  })

  it('rejects mismatching password confirmation before signup', async () => {
    const user = userEvent.setup()
    const client = createMockClient()
    renderGate(client)
    await openRegistration(user)
    await user.type(screen.getByLabelText('Имя профиля'), 'Анна')
    await user.type(screen.getByLabelText('Email'), 'anna@example.test')
    await user.type(screen.getByLabelText('Пароль'), 'Strong-test-password-2026')
    await user.type(screen.getByLabelText('Повторите пароль'), 'Different-password-2026')
    await user.click(screen.getByRole('button', { name: 'Создать аккаунт' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Пароли не совпадают')
    expect(client.auth.signUp).not.toHaveBeenCalled()
  })

  it('shows friendly Auth rejection and network errors', async () => {
    const user = userEvent.setup()
    const client = createMockClient()
    client.auth.signInWithPassword.mockResolvedValue({ data: { user: null, session: null }, error: Object.assign(new Error('Invalid login credentials'), { status: 400, code: 'invalid_credentials' }) })
    renderGate(client)
    await user.type(await screen.findByLabelText('Email'), 'player@example.test')
    await user.type(screen.getByLabelText('Пароль'), 'wrong-password')
    await user.click(screen.getByRole('button', { name: 'Войти' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Не удалось войти. Проверьте email и пароль.')
    expect(getFriendlyAuthError(new TypeError('Load failed'))).toMatch(/связаться с сервисом входа/)
  })

  it('recovers password through email and opens the recovery callback', async () => {
    const user = userEvent.setup()
    const client = createMockClient()
    setAuthUrl('/ne-popadis/')
    renderGate(client)
    await screen.findByRole('heading', { name: 'Войти' })
    await user.click(screen.getByRole('button', { name: 'Забыли пароль?' }))
    await user.type(screen.getByLabelText('Email'), 'player@example.test')
    await user.click(screen.getByRole('button', { name: 'Отправить письмо' }))
    expect((await screen.findByRole('status')).textContent).toMatch(/письмо со ссылкой для восстановления/)
    expect(client.auth.resetPasswordForEmail).toHaveBeenCalledWith('player@example.test', {
      redirectTo: 'http://localhost:3000/ne-popadis/?auth=recovery',
    })
    await user.click(screen.getByRole('button', { name: 'Вернуться ко входу' }))
    setAuthUrl('/ne-popadis/?auth=recovery#access_token=mock-token&type=recovery')
    client.auth.emit('PASSWORD_RECOVERY', session)
    await user.type(await screen.findByLabelText('Новый пароль'), 'New-strong-password-2026')
    await user.type(screen.getByLabelText('Повторите пароль'), 'New-strong-password-2026')
    await user.click(screen.getByRole('button', { name: 'Сохранить новый пароль' }))
    await waitFor(() => expect(client.auth.updateUser).toHaveBeenCalledWith({ password: 'New-strong-password-2026' }))
    expect(await screen.findByRole('heading', { name: 'Пароль обновлён' })).toBeTruthy()
    expect(window.location.pathname).toBe('/ne-popadis/')
    expect(window.location.hash).toBe('')
    expect(sessionStorage.getItem('nepopadis.auth.password-recovery.v1')).toBe('complete')
  })

  it('opens recovery in a clean browser when the SDK event arrives before the gate subscribes', async () => {
    const client = createMockClient()
    setAuthUrl('/ne-popadis/?auth=recovery#access_token=mock-callback-token&type=recovery')
    registerEarlyRecoveryObserver(client)

    // Supabase consumes the URL callback and emits PASSWORD_RECOVERY before
    // React has mounted its screen-level listener.
    client.auth.emit('PASSWORD_RECOVERY', session)
    setAuthUrl('/ne-popadis/?auth=recovery')
    renderGate(client)

    expect(await screen.findByLabelText('Новый пароль')).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Войти' })).toBeNull()
    expect(screen.queryByTestId('personal-game')).toBeNull()
    expect(window.location.search).toBe('')
  })

  it('keeps recovery pending through INITIAL_SESSION and accepts the later PASSWORD_RECOVERY event', async () => {
    const client = createMockClient()
    setAuthUrl('/ne-popadis/?auth=recovery#access_token=mock-callback-token&type=recovery')
    renderGate(client)

    client.auth.emit('INITIAL_SESSION', null)
    // Let getSession finish and the callback URL be cleaned before the SDK's
    // deferred recovery notification arrives.
    expect(await screen.findByRole('heading', { name: 'Ссылка не действует' })).toBeTruthy()
    client.auth.emit('PASSWORD_RECOVERY', session)

    expect(await screen.findByLabelText('Новый пароль')).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Войти' })).toBeNull()
    expect(screen.queryByTestId('personal-game')).toBeNull()
  })

  it('rejects mismatching recovery passwords without calling Supabase', async () => {
    const user = userEvent.setup()
    const client = createMockClient(session)
    setAuthUrl('/ne-popadis/?auth=recovery#access_token=mock-token&type=recovery')
    renderGate(client)
    await user.type(await screen.findByLabelText('Новый пароль'), 'New-strong-password-2026')
    await user.type(screen.getByLabelText('Повторите пароль'), 'A-different-password-2026')
    await user.click(screen.getByRole('button', { name: 'Сохранить новый пароль' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Пароли не совпадают')
    expect(client.auth.updateUser).not.toHaveBeenCalled()
  })

  it('requires a valid minimum password length and prevents duplicate recovery submissions', async () => {
    const user = userEvent.setup()
    const client = createMockClient(session)
    let finishUpdate
    client.auth.updateUser.mockImplementation(() => new Promise((resolve) => { finishUpdate = resolve }))
    setAuthUrl('/ne-popadis/?auth=recovery#access_token=mock-token&type=recovery')
    renderGate(client)
    const newPassword = await screen.findByLabelText('Новый пароль')
    await user.type(newPassword, 'short')
    await user.type(screen.getByLabelText('Повторите пароль'), 'short')
    expect(newPassword.minLength).toBe(8)
    fireEvent.submit(newPassword.closest('form'))
    expect((await screen.findByRole('alert')).textContent).toContain('не менее 8 символов')
    expect(client.auth.updateUser).not.toHaveBeenCalled()
    await user.clear(newPassword)
    await user.clear(screen.getByLabelText('Повторите пароль'))
    await user.type(newPassword, 'New-strong-password-2026')
    await user.type(screen.getByLabelText('Повторите пароль'), 'New-strong-password-2026')
    const submit = screen.getByRole('button', { name: 'Сохранить новый пароль' })
    await user.click(submit)
    await waitFor(() => expect(client.auth.updateUser).toHaveBeenCalledOnce())
    expect(submit.disabled).toBe(true)
    finishUpdate({ data: { user: session.user }, error: null })
    expect(await screen.findByRole('heading', { name: 'Пароль обновлён' })).toBeTruthy()
    expect(client.auth.updateUser).toHaveBeenCalledOnce()
  })

  it('shows a recovery error and keeps the new-password form after Supabase rejects the update', async () => {
    const user = userEvent.setup()
    const client = createMockClient(session)
    client.auth.updateUser.mockResolvedValue({ data: { user: null }, error: Object.assign(new Error('Password is too weak'), { code: 'weak_password' }) })
    setAuthUrl('/ne-popadis/?auth=recovery#access_token=mock-token&type=recovery')
    renderGate(client)
    await user.type(await screen.findByLabelText('Новый пароль'), 'New-strong-password-2026')
    await user.type(screen.getByLabelText('Повторите пароль'), 'New-strong-password-2026')
    await user.click(screen.getByRole('button', { name: 'Сохранить новый пароль' }))
    expect((await screen.findByRole('alert')).textContent).toContain('более надёжный пароль')
    expect(screen.getByLabelText('Новый пароль')).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Пароль обновлён' })).toBeNull()
    expect(sessionStorage.getItem('nepopadis.auth.password-recovery.v1')).toBe('ready')
  })

  it('does not show success if Supabase returns no updated user', async () => {
    const user = userEvent.setup()
    const client = createMockClient(session)
    client.auth.updateUser.mockResolvedValue({ data: { user: null }, error: null })
    setAuthUrl('/ne-popadis/?auth=recovery#access_token=mock-token&type=recovery')
    renderGate(client)
    await user.type(await screen.findByLabelText('Новый пароль'), 'New-strong-password-2026')
    await user.type(screen.getByLabelText('Повторите пароль'), 'New-strong-password-2026')
    await user.click(screen.getByRole('button', { name: 'Сохранить новый пароль' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/Не удалось выполнить запрос/)
    expect(screen.queryByRole('heading', { name: 'Пароль обновлён' })).toBeNull()
  })

  it('shows an expired recovery-link screen instead of the login screen', async () => {
    const client = createMockClient()
    setAuthUrl('/ne-popadis/?auth=recovery&error=access_denied&error_code=otp_expired')
    renderGate(client)
    expect(await screen.findByRole('heading', { name: 'Ссылка не действует' })).toBeTruthy()
    expect(screen.getByText(/устарела|уже использована/)).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Войти' })).toBeNull()
    expect(screen.queryByTestId('personal-game')).toBeNull()
    expect(window.location.search).toBe('')
  })

  it('shows callback errors even when the redirect omitted the recovery marker', async () => {
    const client = createMockClient()
    setAuthUrl('/ne-popadis/#error=access_denied&error_code=otp_expired')
    renderGate(client)

    expect(await screen.findByRole('heading', { name: 'Ссылка не действует' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Войти' })).toBeNull()
    expect(screen.queryByTestId('personal-game')).toBeNull()
  })

  it('accepts a legacy implicit recovery callback without the new query marker', async () => {
    const client = createMockClient(session)
    setAuthUrl('/ne-popadis/#access_token=mock-token&type=recovery')
    renderGate(client)
    expect(await screen.findByLabelText('Новый пароль')).toBeTruthy()
    expect(screen.queryByTestId('personal-game')).toBeNull()
  })

  it('shows a network error when the recovery email request fails', async () => {
    const user = userEvent.setup()
    const client = createMockClient()
    client.auth.resetPasswordForEmail.mockResolvedValue({ data: null, error: new TypeError('Load failed') })
    renderGate(client)
    await screen.findByRole('heading', { name: 'Войти' })
    await user.click(screen.getByRole('button', { name: 'Забыли пароль?' }))
    await user.type(screen.getByLabelText('Email'), 'player@example.test')
    await user.click(screen.getByRole('button', { name: 'Отправить письмо' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/связаться с сервисом входа/)
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('does not treat an existing regular session as proof of a recovery link', async () => {
    const client = createMockClient(session)
    setAuthUrl('/ne-popadis/?auth=recovery')
    renderGate(client)
    expect(await screen.findByRole('heading', { name: 'Ссылка не действует' })).toBeTruthy()
    expect(screen.queryByTestId('personal-game')).toBeNull()
  })

  it('does not accept a recovery type marker without a callback token', async () => {
    const client = createMockClient(session)
    setAuthUrl('/ne-popadis/?type=recovery')
    renderGate(client)
    expect(await screen.findByRole('heading', { name: 'Ссылка не действует' })).toBeTruthy()
    expect(screen.queryByLabelText('Новый пароль')).toBeNull()
    expect(screen.queryByTestId('personal-game')).toBeNull()
  })

  it('restores a pending recovery form after reloading the same tab', async () => {
    const client = createMockClient(session)
    sessionStorage.setItem('nepopadis.auth.password-recovery.v1', 'ready')
    setAuthUrl('/ne-popadis/')
    renderGate(client)
    expect(await screen.findByLabelText('Новый пароль')).toBeTruthy()
    expect(screen.queryByTestId('personal-game')).toBeNull()
  })

  it('restores the confirmed success screen after reload until the user chooses what to do next', async () => {
    const client = createMockClient(session)
    sessionStorage.setItem('nepopadis.auth.password-recovery.v1', 'complete')
    setAuthUrl('/ne-popadis/')
    renderGate(client)
    expect(await screen.findByRole('heading', { name: 'Пароль обновлён' })).toBeTruthy()
    expect(screen.queryByTestId('personal-game')).toBeNull()
  })

  it('lets the user continue into the account after successful password recovery', async () => {
    const user = userEvent.setup()
    const client = createMockClient(session, { row: rowFor() })
    setAuthUrl('/ne-popadis/?auth=recovery#access_token=mock-token&type=recovery')
    renderGate(client)
    await user.type(await screen.findByLabelText('Новый пароль'), 'New-strong-password-2026')
    await user.type(screen.getByLabelText('Повторите пароль'), 'New-strong-password-2026')
    await user.click(screen.getByRole('button', { name: 'Сохранить новый пароль' }))
    await user.click(await screen.findByRole('button', { name: 'Перейти в игру' }))
    expect(await screen.findByTestId('personal-game')).toBeTruthy()
    expect(sessionStorage.getItem('nepopadis.auth.password-recovery.v1')).toBeNull()
  })

  it('lets the user sign in again after successful password recovery', async () => {
    const user = userEvent.setup()
    const client = createMockClient(session, { row: rowFor() })
    setAuthUrl('/ne-popadis/?auth=recovery#access_token=mock-token&type=recovery')
    renderGate(client)
    await user.type(await screen.findByLabelText('Новый пароль'), 'New-strong-password-2026')
    await user.type(screen.getByLabelText('Повторите пароль'), 'New-strong-password-2026')
    await user.click(screen.getByRole('button', { name: 'Сохранить новый пароль' }))
    await user.click(await screen.findByRole('button', { name: 'Войти заново' }))
    expect(client.auth.signOut).toHaveBeenCalledOnce()
    expect(await screen.findByRole('heading', { name: 'Войти' })).toBeTruthy()
    expect(sessionStorage.getItem('nepopadis.auth.password-recovery.v1')).toBeNull()
  })

  it('does not open personal game when initial server read fails', async () => {
    const client = createMockClient(session, { selectError: new TypeError('Load failed') })
    renderGate(client)
    expect(await screen.findByRole('heading', { name: 'Не удалось загрузить игру' })).toBeTruthy()
    expect(screen.queryByTestId('personal-game')).toBeNull()
  })

  it('shows a plain-language message when Auth is not configured', async () => {
    renderGate(null, 'missing env settings')
    expect((await screen.findByRole('alert')).textContent).toBe('Вход сейчас недоступен. Попробуйте позже.')
    expect(screen.queryByText(/Supabase|локальный профиль|учебный режим/i)).toBeNull()
  })
})
