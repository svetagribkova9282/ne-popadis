import { Fragment, useEffect, useRef, useState } from 'react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import fraudMark from '../assets/fraud-mark.svg'
import { consumeEarlyRecoverySession, getSupabaseClient, supabaseConfigError } from './supabaseClient.js'
import {
  clearRecoveryMarker,
  cleanRecoveryCallbackUrl,
  createRecoveryRedirectUrl,
  getRecoveryLinkError,
  inspectRecoveryCallback,
  readRecoveryMarker,
  writeRecoveryMarker,
} from './recovery.js'
import { createInitialUserGameData, loadOrCreateUserGameData, reloadUserGameData, saveUserGameData } from '../storage/userGameDataRepository.js'

function appRedirectUrl() {
  return `${window.location.origin}${window.location.pathname}`
}

function authCallbackType() {
  const callback = inspectRecoveryCallback(window.location.href)
  if (callback.isRecoveryIntent) return 'recovery'
  const url = new URL(window.location.href)
  return new URLSearchParams(url.hash.replace(/^#/, '')).get('type') || url.searchParams.get('type') || ''
}

function cleanAuthCallbackUrl() {
  window.history.replaceState({}, document.title, cleanRecoveryCallbackUrl(window.location.href))
}

function initialRecoveryState() {
  const callback = inspectRecoveryCallback(window.location.href)
  if (callback.hasError) return 'invalid'
  if (callback.isRecoveryIntent) return 'pending'
  return readRecoveryMarker()
}

export function getFriendlyAuthError(error) {
  const message = typeof error?.message === 'string' ? error.message : ''
  const code = String(error?.code ?? '').toLowerCase()
  const status = Number(error?.status)

  if (error?.name === 'AuthRetryableFetchError' || /load failed|failed to fetch|networkerror|network request failed|fetch failed/i.test(message)) {
    return 'Не удалось связаться с сервисом входа. Проверьте подключение к интернету и попробуйте ещё раз.'
  }
  if (status === 429 || /rate.?limit|too_many_requests|over_email_send_rate_limit/i.test(code)) {
    return 'Слишком много попыток. Подождите немного и попробуйте снова.'
  }
  if (code === 'invalid_credentials' || /invalid login credentials/i.test(message)) {
    return 'Не удалось войти. Проверьте email и пароль.'
  }
  if (/email_not_confirmed/i.test(code) || /email not confirmed/i.test(message)) {
    return 'Подтвердите email по ссылке из письма, затем войдите.'
  }
  if (/email_exists|user_already_exists|email_address_not_authorized/i.test(code)) {
    return 'Не удалось создать аккаунт с этим email. Проверьте адрес или попробуйте войти.'
  }
  if (/weak_password/i.test(code) || error?.name === 'AuthWeakPasswordError') {
    return 'Выберите более надёжный пароль длиной не менее 8 символов.'
  }
  if (/otp_expired|invalid_grant|bad_code_verifier|code_verifier/i.test(code)) {
    return getRecoveryLinkError(code)
  }
  if (status >= 500) {
    return 'Сервис входа временно недоступен. Попробуйте позже.'
  }
  return 'Не удалось выполнить запрос. Проверьте введённые данные и попробуйте ещё раз.'
}

function clientLoadMessage() {
  return 'Не удалось загрузить форму входа. Проверьте соединение и обновите страницу.'
}

function AppHeader({ eyebrow = 'ЗАЩИТА АККАУНТА' }) {
  return <header className="topbar auth-topbar">
    <span className="brand-mark"><img src={fraudMark} alt="" aria-hidden="true" /></span>
    <div className="brand-copy"><p className="eyebrow">{eyebrow}</p><h1>Не попадись</h1></div>
  </header>
}

export function SupabaseAuthGate(props) {
  const hasInjectedClient = Object.prototype.hasOwnProperty.call(props, 'client')
  const [client, setClient] = useState(() => hasInjectedClient ? props.client : null)
  const [configError, setConfigError] = useState(() => hasInjectedClient
    ? (props.configError ? 'Вход сейчас недоступен. Попробуйте позже.' : '')
    : (supabaseConfigError ? 'Вход сейчас недоступен. Попробуйте позже.' : ''))
  const [clientReady, setClientReady] = useState(() => hasInjectedClient || Boolean(supabaseConfigError))
  const [session, setSession] = useState(null)
  const [loading, setLoading] = useState(() => !hasInjectedClient && !supabaseConfigError)
  const [recoveryState, setRecoveryState] = useState(initialRecoveryState)
  const [authError, setAuthError] = useState('')
  const [authNotice, setAuthNotice] = useState('')
  const [signingOut, setSigningOut] = useState(false)
  const [gameRecord, setGameRecord] = useState(null)
  const [gameLoading, setGameLoading] = useState(false)
  const [gameLoadError, setGameLoadError] = useState('')
  const [needsDisplayName, setNeedsDisplayName] = useState(false)
  const [displayName, setDisplayName] = useState('')
  const [syncStatus, setSyncStatus] = useState('saved')
  const [syncError, setSyncError] = useState('')
  const [conflict, setConflict] = useState(null)
  const [restoreToken, setRestoreToken] = useState(0)
  const [savingInitialRow, setSavingInitialRow] = useState(false)
  const recordRef = useRef(null)
  const pendingStateRef = useRef(null)
  const savingRunRef = useRef(null)
  const userGenerationRef = useRef(0)
  const conflictRef = useRef(null)
  const activeUserIdRef = useRef(null)
  const latestStateRef = useRef(null)
  const authEventSeenRef = useRef(false)
  const hasSavedRef = useRef(false)
  const recoveryStateRef = useRef(recoveryState)

  function changeRecoveryState(nextState) {
    recoveryStateRef.current = nextState
    setRecoveryState(nextState)
    if (nextState === 'ready' || nextState === 'complete') writeRecoveryMarker(nextState)
    else if (nextState === null || nextState === 'invalid') clearRecoveryMarker()
  }

  const recovery = recoveryState !== null

  useEffect(() => {
    if (hasInjectedClient || supabaseConfigError) return undefined
    let active = true
    getSupabaseClient().then((loadedClient) => {
      if (!active) return
      setClient(loadedClient)
      setClientReady(true)
      if (!loadedClient) setLoading(false)
    }).catch((error) => {
      if (!active) return
      setConfigError(clientLoadMessage())
      setClientReady(true)
      setLoading(false)
    })
    return () => { active = false }
  }, [hasInjectedClient])

  useEffect(() => {
    if (!client) {
      if (clientReady) setLoading(false)
      return undefined
    }

    let active = true
    const { data: { subscription } } = client.auth.onAuthStateChange((event, nextSession) => {
      if (!active) return
      authEventSeenRef.current = true
      setSession(nextSession)
      if (event === 'PASSWORD_RECOVERY') {
        if (nextSession?.user?.id) changeRecoveryState('ready')
        else {
          setAuthError(getRecoveryLinkError())
          changeRecoveryState('invalid')
        }
        if (nextSession?.user?.id) setAuthError('')
        cleanAuthCallbackUrl()
      } else if (event === 'SIGNED_OUT') {
        changeRecoveryState(null)
      } else if (event === 'SIGNED_IN') {
        if (['signup', 'email'].includes(authCallbackType())) {
          setAuthNotice('Адрес подтверждён. Аккаунт готов к использованию.')
          cleanAuthCallbackUrl()
        }
      }
    })

    // Supabase starts URL detection when createClient() runs. Its recovery
    // event can arrive before this React effect subscribes, so the client
    // loader buffers that one event and hands its in-memory session to us.
    const earlyRecoverySession = consumeEarlyRecoverySession(client)
    if (earlyRecoverySession?.user?.id) {
      authEventSeenRef.current = true
      setSession(earlyRecoverySession)
      setAuthError('')
      changeRecoveryState('ready')
      cleanAuthCallbackUrl()
    }

    Promise.resolve(client.auth.getSession()).then(({ data, error }) => {
      if (!active) return
      const restoredSession = data?.session ?? null
      const callback = inspectRecoveryCallback(window.location.href)
      const marker = readRecoveryMarker()
      const recoveryIntent = recoveryStateRef.current !== null || callback.isRecoveryIntent || Boolean(marker)
      if (recoveryIntent && recoveryStateRef.current !== 'ready' && recoveryStateRef.current !== 'complete') {
        if (callback.hasError) {
          setAuthError(getRecoveryLinkError(callback.errorCode))
          changeRecoveryState('invalid')
          cleanAuthCallbackUrl()
        } else if (restoredSession && (marker || callback.hasCallbackPayload)) {
          changeRecoveryState(marker === 'complete' ? 'complete' : 'ready')
          cleanAuthCallbackUrl()
        } else if (!restoredSession || callback.isRecoveryIntent) {
          setAuthError(error ? getRecoveryLinkError(error.code ?? '') : getRecoveryLinkError())
          changeRecoveryState('invalid')
          cleanAuthCallbackUrl()
        }
      } else if (error && !authEventSeenRef.current) {
        setAuthError(getFriendlyAuthError(error))
      }
      if (!authEventSeenRef.current) setSession(restoredSession)
      const queryType = new URL(window.location.href).searchParams.get('type')
      if (restoredSession && ['signup', 'email'].includes(queryType || authCallbackType()) && !recoveryIntent) {
        setAuthNotice('Адрес подтверждён. Аккаунт готов к использованию.')
        cleanAuthCallbackUrl()
      }
      setLoading(false)
    }).catch((error) => {
      if (!active) return
      const callback = inspectRecoveryCallback(window.location.href)
      const recoveryIntent = recoveryStateRef.current !== null || callback.isRecoveryIntent || Boolean(readRecoveryMarker())
      if (recoveryIntent && recoveryStateRef.current !== 'ready' && recoveryStateRef.current !== 'complete') {
        setAuthError(getRecoveryLinkError(error?.code ?? ''))
        changeRecoveryState('invalid')
        cleanAuthCallbackUrl()
      } else if (!authEventSeenRef.current) {
        setAuthError(getFriendlyAuthError(error))
      }
      if (!authEventSeenRef.current) {
        setSession(null)
      }
      setLoading(false)
    })

    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [client, clientReady])

  useEffect(() => {
    const user = session?.user
    userGenerationRef.current += 1
    if (!user?.id || recovery) {
      activeUserIdRef.current = null
      recordRef.current = null
      pendingStateRef.current = null
      latestStateRef.current = null
      conflictRef.current = null
      setGameRecord(null)
      setGameLoading(false)
      setGameLoadError('')
      setNeedsDisplayName(false)
      setConflict(null)
      setSyncStatus('saved')
      setSyncError('')
      return undefined
    }

    let active = true
    activeUserIdRef.current = user.id
    hasSavedRef.current = false
    recordRef.current = null
    pendingStateRef.current = null
    latestStateRef.current = null
    conflictRef.current = null
    setGameRecord(null)
    setGameLoading(true)
    setGameLoadError('')
    setNeedsDisplayName(false)
    setDisplayName(typeof user.user_metadata?.display_name === 'string' ? user.user_metadata.display_name : '')
    setConflict(null)
    setSyncStatus('saved')
    setSyncError('')

    loadOrCreateUserGameData(client, user).then((result) => {
      if (!active || activeUserIdRef.current !== user.id) return
      if (result.kind === 'needs-display-name') {
        setNeedsDisplayName(true)
      } else {
        recordRef.current = result.record
        setGameRecord(result.record)
      }
    }).catch((error) => {
      if (!active || activeUserIdRef.current !== user.id) return
      setGameLoadError('Не удалось загрузить сохранённую игру. Проверьте подключение и повторите попытку. Ваши данные не изменены.')
      setSyncError(error instanceof Error ? error.message : '')
    }).finally(() => {
      if (active && activeUserIdRef.current === user.id) setGameLoading(false)
    })

    return () => { active = false }
  }, [client, session?.user?.id, recovery])

  async function loadGameAgain() {
    const user = session?.user
    if (!user?.id || !client) return
    const userId = user.id
    setGameLoading(true)
    setGameLoadError('')
    try {
      const result = await loadOrCreateUserGameData(client, user)
      if (activeUserIdRef.current !== user.id) return
      if (result.kind === 'needs-display-name') setNeedsDisplayName(true)
      else {
        recordRef.current = result.record
        setGameRecord(result.record)
        setNeedsDisplayName(false)
      }
    } catch (error) {
      if (activeUserIdRef.current !== userId) return
      setGameLoadError('Не удалось загрузить сохранённую игру. Проверьте подключение и повторите попытку. Ваши данные не изменены.')
      setSyncError(error instanceof Error ? error.message : '')
    } finally {
      if (activeUserIdRef.current === userId) setGameLoading(false)
    }
  }

  async function submitDisplayName(event) {
    event.preventDefault()
    const user = session?.user
    if (!user?.id || !client || !displayName.trim()) return
    const userId = user.id
    setSavingInitialRow(true)
    setGameLoadError('')
    try {
      const record = await createInitialUserGameData(client, user, displayName)
      if (activeUserIdRef.current !== user.id) return
      recordRef.current = record
      setGameRecord(record)
      setNeedsDisplayName(false)
    } catch (error) {
      if (activeUserIdRef.current !== userId) return
      setGameLoadError(error instanceof Error && /Load failed|fetch|network/i.test(error.message)
        ? 'Нет связи с сервером. Начальная игра не создана. Проверьте подключение и повторите попытку.'
        : 'Не удалось создать начальное сохранение. Ваши данные не изменены. Проверьте имя и повторите попытку.')
      setSyncError(error instanceof Error ? error.message : '')
    } finally {
      if (activeUserIdRef.current === userId) setSavingInitialRow(false)
    }
  }

  async function drainSaveQueue(userId) {
    const generation = userGenerationRef.current
    if (savingRunRef.current?.userId === userId && savingRunRef.current?.generation === generation) return
    if (conflictRef.current || activeUserIdRef.current !== userId) return
    const run = { userId, generation }
    savingRunRef.current = run
    const isCurrentRun = () => savingRunRef.current === run
    setSyncStatus('saving')
    setSyncError('')
    let failed = false
    let inFlightState = null
    try {
      while (pendingStateRef.current && !conflictRef.current && activeUserIdRef.current === userId && userGenerationRef.current === generation) {
        const stateToSave = pendingStateRef.current
        inFlightState = stateToSave
        pendingStateRef.current = null
        const baseRecord = recordRef.current
        const user = session?.user
        if (!user || user.id !== userId || baseRecord?.user_id !== userId) throw new Error('Сессия аккаунта изменилась. Сохранение остановлено.')
        const outcome = await saveUserGameData(client, user, baseRecord, stateToSave)
        if (!isCurrentRun() || activeUserIdRef.current !== userId || userGenerationRef.current !== generation) return
        if (!outcome.saved) {
          const remoteRecord = await reloadUserGameData(client, user)
          if (!isCurrentRun() || activeUserIdRef.current !== userId || userGenerationRef.current !== generation) return
          const localState = latestStateRef.current ?? stateToSave
          const nextConflict = { remote: remoteRecord, local: localState }
          conflictRef.current = nextConflict
          pendingStateRef.current = localState
          setConflict(nextConflict)
          setSyncStatus('conflict')
          setSyncError('Сохранение изменилось в другом браузере. Выберите, какую версию оставить.')
          break
        }
        recordRef.current = outcome.record
        hasSavedRef.current = true
        setGameRecord(outcome.record)
        inFlightState = null
      }
      if (isCurrentRun() && !conflictRef.current && activeUserIdRef.current === userId && userGenerationRef.current === generation) {
        setSyncStatus(pendingStateRef.current ? 'saving' : 'saved')
      }
    } catch (error) {
      if (!isCurrentRun() || activeUserIdRef.current !== userId || userGenerationRef.current !== generation) return
      failed = true
      if (pendingStateRef.current === null) pendingStateRef.current = inFlightState ?? latestStateRef.current
      setSyncError(/Load failed|failed to fetch|network|fetch failed/i.test(error?.message ?? '')
        ? 'Нет связи с сервером. Изменения остались в этой вкладке.'
        : 'Сервер не подтвердил сохранение. Изменения остались в этой вкладке.')
      setSyncStatus('error')
    } finally {
      if (isCurrentRun()) savingRunRef.current = null
      if (isCurrentRun() && !failed && pendingStateRef.current && !conflictRef.current && activeUserIdRef.current === userId && userGenerationRef.current === generation) {
        queueMicrotask(() => drainSaveQueue(userId))
      }
    }
  }

  function persistState(nextState) {
    const userId = session?.user?.id
    if (!userId || activeUserIdRef.current !== userId || !recordRef.current) return
    latestStateRef.current = nextState
    pendingStateRef.current = nextState
    if (conflictRef.current) {
      const updatedConflict = { ...conflictRef.current, local: nextState }
      conflictRef.current = updatedConflict
      setConflict(updatedConflict)
      return
    }
    setSyncStatus('saving')
    void drainSaveQueue(userId)
  }

  async function retrySave() {
    const userId = session?.user?.id
    if (!userId || !pendingStateRef.current || conflictRef.current) return
    await drainSaveQueue(userId)
  }

  function useRemoteVersion() {
    const current = conflictRef.current
    if (!current) return
    recordRef.current = current.remote
    pendingStateRef.current = null
    latestStateRef.current = current.remote.game_state
    conflictRef.current = null
    setConflict(null)
    setGameRecord(current.remote)
    setRestoreToken((token) => token + 1)
    setSyncStatus('saved')
    setSyncError('')
  }

  function keepThisTabVersion() {
    const current = conflictRef.current
    if (!current) return
    recordRef.current = current.remote
    pendingStateRef.current = latestStateRef.current ?? current.local
    conflictRef.current = null
    setConflict(null)
    setSyncStatus('saving')
    setSyncError('')
    void drainSaveQueue(session.user.id)
  }

  async function signOut() {
    if ((pendingStateRef.current || savingRunRef.current || conflictRef.current)
      && !window.confirm('В этой вкладке есть изменения, которые ещё не подтверждены сервером. Выйти и отказаться от них?')) return
    setSigningOut(true)
    setAuthError('')
    try {
      const { error } = await client.auth.signOut()
      if (error) throw error
      setSession(null)
      changeRecoveryState(null)
      activeUserIdRef.current = null
      userGenerationRef.current += 1
      recordRef.current = null
      pendingStateRef.current = null
      latestStateRef.current = null
      conflictRef.current = null
      setGameRecord(null)
      setConflict(null)
      setSyncStatus('saved')
      setAuthNotice('Вы вышли из аккаунта.')
      return true
    } catch (error) {
      setAuthError(getFriendlyAuthError(error))
      return false
    } finally {
      setSigningOut(false)
    }
  }

  if (loading) {
    return <main className="shell auth-shell">
      <AppHeader />
      <Card className="auth-card"><p role="status" className="auth-intro">Восстанавливаем сессию…</p></Card>
    </main>
  }

  if (recoveryState === 'pending') {
    if (client) {
      return <main className="shell auth-shell"><AppHeader /><Card className="auth-card">
        <h2>Проверяем ссылку</h2>
        <p role="status" className="auth-intro">Подготавливаем безопасную форму смены пароля…</p>
      </Card></main>
    }
  }

  if (session && !recovery && (gameLoading || (gameRecord?.user_id !== session.user?.id && !needsDisplayName && !gameLoadError))) {
    return <main className="shell auth-shell">
      <AppHeader />
      <Card className="auth-card"><p role="status" className="auth-intro">Загружаем вашу игру…</p></Card>
    </main>
  }

  if (session && !recovery && gameLoadError) {
    return <main className="shell auth-shell"><AppHeader /><Card className="auth-card">
      <h2>Не удалось загрузить игру</h2>
      <p className="auth-intro">Сохранённые данные не изменены. Проверьте подключение и повторите попытку.</p>
      <Alert variant="destructive" className="auth-error" role="alert">{gameLoadError}</Alert>
      <Button type="button" className="button button-primary auth-submit" onClick={loadGameAgain} disabled={gameLoading}>Повторить загрузку</Button>
      <Button type="button" variant="secondary" className="button button-secondary auth-submit" onClick={signOut} disabled={signingOut}>Выйти</Button>
    </Card></main>
  }

  if (session && !recovery && needsDisplayName) {
    return <main className="shell auth-shell"><AppHeader /><Card className="auth-card">
      <h2>Как к вам обращаться?</h2>
      <p className="auth-intro">Это имя будет отображаться в игре. Старые сохранения на этом устройстве останутся нетронутыми.</p>
      {gameLoadError && <Alert variant="destructive" className="auth-error" role="alert">{gameLoadError}</Alert>}
      <form className="auth-form" onSubmit={submitDisplayName}>
        <label htmlFor="game-display-name">Имя профиля</label>
        <input id="game-display-name" type="text" maxLength={80} required value={displayName} onChange={(event) => setDisplayName(event.target.value)} />
        <Button type="submit" className="button button-primary auth-submit" disabled={savingInitialRow}>{savingInitialRow ? 'Создаём сохранение…' : 'Продолжить'}</Button>
      </form>
      <Button type="button" variant="secondary" className="button button-secondary auth-submit" onClick={signOut} disabled={signingOut}>Выйти</Button>
    </Card></main>
  }

  if (session && !recovery && gameRecord?.user_id === session.user?.id) {
    const child = typeof props.children === 'function'
      ? props.children({ user: session.user, record: gameRecord, persistState, onSignOut: signOut, restoreToken })
      : props.children
    return <>
      {(syncStatus !== 'saved' || hasSavedRef.current) && <section className={`game-sync-banner game-sync-${syncStatus}`} role={syncStatus === 'error' || syncStatus === 'conflict' ? 'alert' : 'status'}>
        <p>{syncStatus === 'saving' ? 'Сохраняем игровой прогресс…' : syncStatus === 'conflict' ? syncError || 'Сохранение изменилось в другом браузере.' : syncStatus === 'error' ? `Не удалось подтвердить сохранение. ${syncError || 'Изменения остались в этой вкладке.'}` : 'Игровой прогресс сохранён.'}</p>
        {syncStatus === 'error' && <Button type="button" variant="secondary" onClick={retrySave}>Повторить сохранение</Button>}
        {conflict && <div className="game-sync-actions">
          <Button type="button" variant="secondary" onClick={useRemoteVersion}>Загрузить версию с сервера</Button>
          <Button type="button" variant="secondary" onClick={keepThisTabVersion}>Явно заменить серверную версию действиями из этой вкладки</Button>
        </div>}
      </section>}
      <Fragment key={session.user.id}>{child}</Fragment>
    </>
  }

  return <SupabaseAuthScreen
    client={client}
    configError={configError}
    externalError={authError}
    externalNotice={authNotice}
    recoveryState={recoveryState === 'pending' && !client ? 'invalid' : recoveryState}
    onRecoveryDone={() => changeRecoveryState('complete')}
    onRecoveryCancel={() => { changeRecoveryState(null); setAuthError('') }}
    recoverySignOutPending={signingOut}
    onRecoverySignIn={async () => {
      const signedOut = await signOut()
      if (signedOut) changeRecoveryState(null)
    }}
  />
}

function SupabaseAuthScreen({ client, configError, externalError, externalNotice, recoveryState, recoverySignOutPending, onRecoveryDone, onRecoveryCancel, onRecoverySignIn }) {
  const [mode, setMode] = useState('login')
  const [displayName, setDisplayName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [passwordConfirmation, setPasswordConfirmation] = useState('')
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const activeError = error || externalError
  const activeNotice = notice || externalNotice

  function switchMode(nextMode) {
    setMode(nextMode)
    setPassword('')
    setPasswordConfirmation('')
    setError('')
    setNotice('')
  }

  async function submit(event) {
    event.preventDefault()
    if (busyRef.current) return
    setError('')
    setNotice('')
    busyRef.current = true
    setBusy(true)
    try {
      if (!client) return
      const cleanEmail = email.trim()
      const recovery = recoveryState === 'ready'
      if (mode === 'register' && password !== passwordConfirmation) {
        setError('Пароли не совпадают. Проверьте оба поля.')
        return
      }
      if (mode === 'register' && !displayName.trim()) {
        setError('Введите имя профиля.')
        return
      }
      if (recovery) {
        if (password !== passwordConfirmation) {
          setError('Пароли не совпадают. Проверьте оба поля.')
          return
        }
        if (password.length < 8) {
          setError('Новый пароль должен содержать не менее 8 символов.')
          return
        }
        const { data: updatedUserData, error: updateError } = await client.auth.updateUser({ password })
        if (updateError) throw updateError
        if (!updatedUserData?.user?.id) throw new Error('Auth did not confirm the password update.')
        onRecoveryDone()
        return
      }
      if (mode === 'register') {
        const { data, error: signUpError } = await client.auth.signUp({
          email: cleanEmail,
          password,
          options: {
            emailRedirectTo: appRedirectUrl(),
            data: { display_name: displayName.trim().slice(0, 80) },
          },
        })
        if (signUpError) throw signUpError
        setPassword('')
        setPasswordConfirmation('')
        if (data?.session) {
          setNotice('Аккаунт создан.')
        } else {
          setNotice('Проверьте почту и подтвердите адрес по ссылке. После этого вернитесь сюда и войдите.')
          setMode('login')
        }
      } else if (mode === 'reset') {
        const { error: resetError } = await client.auth.resetPasswordForEmail(cleanEmail, { redirectTo: createRecoveryRedirectUrl(appRedirectUrl()) })
        if (resetError) throw resetError
        setPassword('')
        setNotice('Если аккаунт с таким адресом существует, письмо со ссылкой для восстановления уже отправлено.')
      } else {
        const { error: signInError } = await client.auth.signInWithPassword({ email: cleanEmail, password })
        if (signInError) throw signInError
      }
    } catch (error) {
      setError(getFriendlyAuthError(error))
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const recovery = recoveryState === 'ready'
  const title = recovery
    ? 'Создать новый пароль'
    : mode === 'register' ? 'Создать профиль' : mode === 'reset' ? 'Восстановить пароль' : 'Войти'

  if (recoveryState === 'invalid') {
    return <main className="shell auth-shell"><AppHeader eyebrow="ВОССТАНОВЛЕНИЕ ДОСТУПА" /><Card className="auth-card">
      <h2>Ссылка не действует</h2>
      <p className="auth-intro">{externalError || configError || 'Ссылка для восстановления устарела, уже использована или не прошла проверку. Запросите новое письмо и откройте ссылку из него.'}</p>
      <Button type="button" className="button button-primary auth-submit" onClick={onRecoveryCancel}>Вернуться ко входу</Button>
    </Card></main>
  }

  if (recoveryState === 'complete') {
    return <main className="shell auth-shell"><AppHeader eyebrow="ВОССТАНОВЛЕНИЕ ДОСТУПА" /><Card className="auth-card">
      <h2>Пароль обновлён</h2>
      <p role="status" className="auth-intro">Supabase подтвердил смену пароля. Теперь вы можете продолжить работу в аккаунте или войти заново.</p>
      {externalError && <Alert variant="destructive" className="auth-error" role="alert">{externalError}</Alert>}
      <Button type="button" className="button button-primary auth-submit" onClick={onRecoveryCancel}>Перейти в игру</Button>
      <Button type="button" variant="secondary" className="button button-secondary auth-submit" onClick={onRecoverySignIn} disabled={busy || recoverySignOutPending}>{recoverySignOutPending ? 'Выходим…' : 'Войти заново'}</Button>
    </Card></main>
  }

  return <main className="shell auth-shell">
    <AppHeader eyebrow="АККАУНТ И ПРОГРЕСС" />
    <Card className="auth-card">
      <h2>{title}</h2>
      {recovery && <p className="auth-intro">Придумайте новый пароль и повторите его для проверки.</p>}
      {configError && <Alert variant="destructive" className="auth-error">{configError}</Alert>}
      {!configError && <form className="auth-form" onSubmit={submit}>
        {mode === 'register' && !recovery && <>
          <label htmlFor="auth-display-name">Имя профиля</label>
          <input id="auth-display-name" name="displayName" type="text" autoComplete="nickname" maxLength={80} value={displayName} onChange={(event) => setDisplayName(event.target.value)} required />
        </>}
        {!recovery && <>
          <label htmlFor="auth-email">Email</label>
          <input id="auth-email" name="email" type="email" autoComplete="email" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} required />
        </>}
        {mode !== 'reset' || recovery ? <>
          <label htmlFor="auth-password">{recovery ? 'Новый пароль' : 'Пароль'}</label>
          <input id="auth-password" name="password" type="password" autoComplete={recovery || mode === 'register' ? 'new-password' : 'current-password'} minLength={recovery || mode === 'register' ? 8 : undefined} maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} required />
          {(mode === 'register' || recovery) && <>
            <label htmlFor="auth-password-confirmation">Повторите пароль</label>
            <input id="auth-password-confirmation" name="passwordConfirmation" type="password" autoComplete="new-password" minLength={recovery || mode === 'register' ? 8 : undefined} maxLength={128} value={passwordConfirmation} onChange={(event) => setPasswordConfirmation(event.target.value)} required />
          </>}
        </> : <p className="auth-hint">Мы отправим письмо со ссылкой для восстановления доступа.</p>}
        {activeError && <Alert variant="destructive" className="auth-error">{activeError}</Alert>}
        {activeNotice && <p role="status" className="auth-status">{activeNotice}</p>}
        <Button type="submit" className="button button-primary auth-submit" disabled={busy || Boolean(configError)}>
          {busy ? 'Подождите…' : recovery ? 'Сохранить новый пароль' : mode === 'register' ? 'Создать аккаунт' : mode === 'reset' ? 'Отправить письмо' : 'Войти'}
        </Button>
      </form>}
      {!configError && !recovery && mode === 'login' && <Button type="button" variant="link" className="auth-link-button" onClick={() => { setMode('reset'); setError(''); setNotice('') }}>Забыли пароль?</Button>}
      {!configError && !recovery && mode === 'reset' && <Button type="button" variant="link" className="auth-link-button" onClick={() => { setMode('login'); setError(''); setNotice('') }}>Вернуться ко входу</Button>}
      {!configError && !recovery && mode === 'login' && <p className="auth-mode-switch">Нет профиля? <Button type="button" variant="link" className="auth-mode-link" onClick={() => switchMode('register')}>Создать профиль</Button></p>}
      {!configError && !recovery && mode === 'register' && <p className="auth-mode-switch">Уже есть профиль? <Button type="button" variant="link" className="auth-mode-link" onClick={() => switchMode('login')}>Войти</Button></p>}
      {recovery && <p className="auth-hint">Минимальная длина — 8 символов. Смена завершится только после подтверждения от сервиса.</p>}
    </Card>
  </main>
}
