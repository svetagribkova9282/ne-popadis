import { useEffect, useRef, useState } from 'react'
import scenarios from './data/scenarios.json'
import fraudStatistics from './data/fraud-statistics.json'
import { calculateResult, createInitialState, createRound, getStats, getUnavailableCategories, updateEntry } from './game/game.js'
import { loginLocalProfile, registerLocalProfile } from './auth/profiles.js'
import { clearActiveProfile, getActiveProfile, hasLegacyState, readProfiles, readProfileState, saveProfileState } from './storage/profileStorage.js'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import fraudMark from './assets/fraud-mark.svg'
import { CallIncomingView } from './components/inbox/CallIncomingView.jsx'
import { CommunicationView } from './components/inbox/CommunicationView.jsx'
import { LibraryScreen } from './components/library/LibraryScreen.jsx'
import { FriendChallengeBuilder } from './components/friend/FriendChallengeBuilder.jsx'
import { getScenarioFormat } from './data/scenario-schema.js'
import { getLearnedScenarioIds } from './library/library.js'
import { createMistakeSession, getMistakeQueueIds, normalizeMistakeTrainingState, recordActionOutcome } from './practice/mistakeTraining.js'
import { getProgressData } from './progress/progress.js'
import { ProgressScreen } from './components/progress/ProgressScreen.jsx'
import { ScenarioSources } from './components/common/ScenarioSources.jsx'
import { createFriendSession, readFriendChallenge, readFriendSessionState, saveFriendSession } from './game/friendChallenge.js'

function handleSegmentKeyDown(event, segmentId, onToggle) {
  if (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'Spacebar') return
  event.preventDefault()
  if (event.repeat) return
  onToggle(segmentId)
}

function communicationRevealed(scenario, entry) {
  if (scenario?.presentation?.revealMode !== 'stepwise') return true
  if (entry.revealedStageIndex === undefined) return true
  return entry.revealedStageIndex >= scenario.presentation.stages.length - 1
}

function situationCountLabel(count) {
  const remainder = count % 10
  const lastTwo = count % 100
  const noun = lastTwo >= 11 && lastTwo <= 14 ? 'ситуаций' : remainder === 1 ? 'ситуация' : remainder >= 2 && remainder <= 4 ? 'ситуации' : 'ситуаций'
  return `${count} ${noun}`
}

function App() {
  const [friendRoute, setFriendRoute] = useState(() => readFriendChallenge(window.location.search, scenarios))

  function exitFriendRoute() {
    const url = new URL(window.location.href)
    url.searchParams.delete('friend')
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
    setFriendRoute(readFriendChallenge(url.search, scenarios))
  }

  if (friendRoute.kind === 'valid') return <FriendChallengeApp ids={friendRoute.ids} onExit={exitFriendRoute} />
  if (friendRoute.kind === 'invalid') return <InvalidFriendChallenge onExit={exitFriendRoute} />
  return <AuthenticatedApp />
}

function AuthenticatedApp() {
  const [profiles, setProfiles] = useState(readProfiles)
  const [bootState] = useState(() => {
    const profile = getActiveProfile(profiles)
    try {
      return { profile, state: profile ? readProfileState(profile) : createInitialState(), error: false }
    } catch {
      return { profile, state: createInitialState(profile || undefined), error: true }
    }
  })
  const [currentProfile, setCurrentProfile] = useState(bootState.profile)
  const [state, setState] = useState(bootState.state)
  const stateRef = useRef(state)
  const profileRef = useRef(currentProfile)
  const [storageError, setStorageError] = useState(bootState.error)
  const [corruptProfileName] = useState(bootState.error ? bootState.profile?.name : '')
  const [primaryView, setPrimaryView] = useState('home')
  const [authError, setAuthError] = useState('')
  const [authBusy, setAuthBusy] = useState(false)
  const [authMode, setAuthMode] = useState(hasLegacyState() && !profiles.some((profile) => profile.migratedLegacy) ? 'migrate' : 'login')
  const scenarioById = new Map(scenarios.map((scenario) => [scenario.id, scenario]))
  const sessionMode = primaryView === 'mistake-training' ? 'mistake-training' : 'round'
  const session = sessionMode === 'mistake-training' ? state.mistakeTraining?.activeSession : state.activeSession
  const entry = session?.items[session.index]
  const scenario = entry ? scenarioById.get(entry.scenarioId) : null
  const stats = getStats(state, scenarios)
  const learnedScenarioIds = getLearnedScenarioIds(state)
  const unavailableCategories = getUnavailableCategories(scenarios)
  const mistakeQueue = getMistakeQueueIds(state, scenarios).map((id) => scenarioById.get(id)).filter(Boolean)
  const progressData = getProgressData(state, scenarios)

  function commit(updater) {
    const profile = profileRef.current
    if (!profile) return
    const next = updater(stateRef.current)
    try {
      saveProfileState(profile, next)
      stateRef.current = next
      setState(next)
      setStorageError(false)
    } catch {
      setStorageError(true)
    }
  }

  function startRound() {
    if (stateRef.current.activeSession) {
      setPrimaryView('game')
      return
    }
    commit((current) => {
      if (current.activeSession) return current
      const activeSession = createRound(current, scenarios)
      if (!activeSession) return current
      return { ...current, activeSession, lastRound: null }
    })
    if (stateRef.current.activeSession) setPrimaryView('game')
  }

  function openMistakeTraining() {
    setPrimaryView('mistakes')
  }

  function startMistakeTraining(scenarioIds = mistakeQueue.map((item) => item.id)) {
    commit((current) => {
      const normalized = normalizeMistakeTrainingState(current)
      if (normalized.mistakeTraining.activeSession) return normalized
      const activeSession = createMistakeSession(normalized, scenarioIds, scenarios)
      if (!activeSession) return normalized
      return { ...normalized, mistakeTraining: { ...normalized.mistakeTraining, activeSession, lastSessionSummary: null } }
    })
    if (stateRef.current.mistakeTraining?.activeSession) setPrimaryView('mistake-training')
  }

  function continueMistakeTraining() {
    if (stateRef.current.mistakeTraining?.activeSession) setPrimaryView('mistake-training')
  }

  function currentSession(current) {
    return sessionMode === 'mistake-training' ? current.mistakeTraining?.activeSession : current.activeSession
  }

  function withSession(current, activeSession) {
    if (sessionMode === 'mistake-training') {
      const training = normalizeMistakeTrainingState(current).mistakeTraining
      return { ...current, mistakeTraining: { ...training, activeSession } }
    }
    return { ...current, activeSession }
  }

  function lockAnswer(answerId) {
    commit((current) => {
      const active = currentSession(current)
      const currentEntry = active?.items[active.index]
      if (!currentEntry || currentEntry.answerId || currentEntry.checked || !communicationRevealed(scenarioById.get(currentEntry.scenarioId), currentEntry)) return current
      return withSession(current, updateEntry(active, active.index, (item) => ({ ...item, answerId })))
    })
  }

  function continueCall() {
    commit((current) => {
      const active = currentSession(current)
      const currentEntry = active?.items[active.index]
      const currentScenario = scenarioById.get(currentEntry?.scenarioId)
      if (!currentEntry || currentEntry.answerId || currentEntry.checked || !currentScenario?.presentation?.stages) return current
      const lastIndex = currentScenario.presentation.stages.length - 1
      if ((currentEntry.revealedStageIndex ?? lastIndex) >= lastIndex) return current
      return withSession(current, updateEntry(active, active.index, (item) => ({ ...item, revealedStageIndex: item.revealedStageIndex + 1 })))
    })
  }

  function toggleSegment(segmentId) {
    commit((current) => {
      const active = currentSession(current)
      const currentEntry = active?.items[active.index]
      if (!currentEntry?.answerId || currentEntry.checked) return current
      return withSession(current, updateEntry(active, active.index, (item) => {
          const selected = new Set(item.selectedSegmentIds)
          if (selected.has(segmentId)) selected.delete(segmentId)
          else selected.add(segmentId)
          return { ...item, selectedSegmentIds: [...selected] }
        }))
    })
  }

  function checkScenario() {
    commit((current) => {
      const active = currentSession(current)
      const currentEntry = active?.items[active.index]
      if (!currentEntry?.answerId || currentEntry.checked) return current
      const calculated = calculateResult(scenarioById.get(currentEntry.scenarioId), currentEntry)
      const result = sessionMode === 'mistake-training' ? { ...calculated, points: 0 } : calculated
      const next = withSession(current, updateEntry(active, active.index, (item) => ({
          ...item,
          checked: true,
          result,
        })))
      const training = normalizeMistakeTrainingState(next).mistakeTraining
      return { ...next, mistakeTraining: recordActionOutcome(training, currentEntry.scenarioId, result.actionCorrect) }
    })
  }

  function advance() {
    if (sessionMode === 'mistake-training') {
      commit((current) => {
        const training = normalizeMistakeTrainingState(current).mistakeTraining
        const active = training.activeSession
        const currentEntry = active?.items[active.index]
        if (!currentEntry?.checked) return current
        if (active.index < active.items.length - 1) {
          return { ...current, mistakeTraining: { ...training, activeSession: { ...active, index: active.index + 1 } } }
        }
        const correctedScenarioIds = active.items.filter((item) => item.result?.actionCorrect).map((item) => item.scenarioId)
        const remainingScenarioIds = active.items.filter((item) => item.result?.actionCorrect === false).map((item) => item.scenarioId)
        return {
          ...current,
          mistakeTraining: {
            ...training,
            activeSession: null,
            lastSessionSummary: { completedAt: new Date().toISOString(), correctedScenarioIds, remainingScenarioIds },
          },
        }
      })
      setPrimaryView('mistakes')
      return
    }
    commit((current) => {
      const active = current.activeSession
      const currentEntry = active?.items[active.index]
      if (!currentEntry?.checked) return current
      if (active.index < active.items.length - 1) {
        return { ...current, activeSession: { ...active, index: active.index + 1 } }
      }

      const completed = {
        ...active,
        completedAt: new Date().toISOString(),
        score: active.items.reduce((total, item) => total + (item.result?.points ?? 0), 0),
      }
      return {
        ...current,
        activeSession: null,
        completedRounds: [...current.completedRounds, completed],
        lastRound: completed,
      }
    })
  }

  function goHome() {
    commit((current) => ({ ...current, lastRound: null }))
    setPrimaryView('home')
  }

  async function handleRegister(name, password) {
    setAuthError('')
    setAuthBusy(true)
    try {
      const result = await registerLocalProfile(name, password, { migrate: authMode === 'migrate' })
      setProfiles(result.profiles)
      profileRef.current = result.profile
      stateRef.current = result.state
      setCurrentProfile(result.profile)
      setState(result.state)
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : 'Не удалось создать профиль. Попробуйте еще раз.')
    } finally {
      setAuthBusy(false)
    }
  }

  async function handleLogin(name, password) {
    setAuthError('')
    setAuthBusy(true)
    try {
      const result = await loginLocalProfile(name, password)
      setProfiles(readProfiles())
      profileRef.current = result.profile
      stateRef.current = result.state
      setCurrentProfile(result.profile)
      setState(result.state)
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : 'Не удалось войти. Проверьте данные и повторите попытку.')
    } finally {
      setAuthBusy(false)
    }
  }

  function handleLogout() {
    try {
      clearActiveProfile()
      profileRef.current = null
      stateRef.current = createInitialState()
      setCurrentProfile(null)
      setState(createInitialState())
      setAuthError('')
      setAuthMode('login')
      setPrimaryView('home')
    } catch {
      setStorageError(true)
    }
  }

  if (storageError) {
    return <main className="shell"><Alert variant="destructive" className="storage-error">Не удалось загрузить данные профиля «{corruptProfileName || 'Текущий профиль'}». Исходная запись сохранена без изменений. Можно выйти и создать другой профиль.</Alert><Button type="button" className="button button-primary" onClick={handleLogout}>Выбрать другой профиль</Button></main>
  }

  if (!currentProfile) {
    return <AuthScreen
      mode={authMode}
      onModeChange={setAuthMode}
      onLogin={handleLogin}
      onRegister={handleRegister}
      busy={authBusy}
      error={authError}
    />
  }

  if (primaryView === 'game' && session && scenario && entry) {
    if (entry.checked) {
      return <ReviewScreen scenario={scenario} entry={entry} session={session} onContinue={advance} />
    }
    if (entry.answerId) {
      return <ScenarioScreen scenario={scenario} entry={entry} session={session} onToggle={toggleSegment} onCheck={checkScenario} />
    }
    return <ScenarioScreen scenario={scenario} entry={entry} session={session} onAnswer={lockAnswer} onContinueCall={continueCall} />
  }

  if (primaryView === 'mistake-training' && session && scenario && entry) {
    if (entry.checked) {
      return <ReviewScreen scenario={scenario} entry={entry} session={session} training onContinue={advance} />
    }
    if (entry.answerId) {
      return <ScenarioScreen scenario={scenario} entry={entry} session={session} onToggle={toggleSegment} onCheck={checkScenario} />
    }
    return <ScenarioScreen scenario={scenario} entry={entry} session={session} onAnswer={lockAnswer} onContinueCall={continueCall} />
  }

  if (primaryView === 'mistakes') {
    return <MistakeTrainingScreen
      profile={currentProfile}
      onLogout={handleLogout}
      queue={mistakeQueue}
      activeSession={state.mistakeTraining?.activeSession}
      lastSessionSummary={state.mistakeTraining?.lastSessionSummary}
      scenarioById={scenarioById}
      onStart={startMistakeTraining}
      onContinue={continueMistakeTraining}
      onBack={() => setPrimaryView('home')}
    />
  }

  if (primaryView === 'progress') {
    return <ProgressScreen
      profile={currentProfile}
      data={progressData}
      mistakeCount={mistakeQueue.length}
      onBack={() => setPrimaryView('home')}
      onLogout={handleLogout}
      onOpenMistakes={openMistakeTraining}
    />
  }

  if (primaryView === 'friend-create') {
    return <FriendChallengeBuilder scenarios={scenarios} onBack={() => setPrimaryView('home')} />
  }

  if (state.lastRound) {
    return <SummaryScreen round={state.lastRound} stats={stats} onAgain={startRound} onHome={goHome} />
  }

  if (primaryView === 'library') {
    return <LibraryScreen
      scenarios={scenarios}
      learnedScenarioIds={learnedScenarioIds}
      profile={currentProfile}
      onLogout={handleLogout}
      onBack={() => setPrimaryView('home')}
    />
  }

  return <HomeScreen state={state} stats={stats} unavailableCategories={unavailableCategories} profile={currentProfile} learnedScenarioIds={learnedScenarioIds} scenarioCount={scenarios.length} mistakeCount={mistakeQueue.length} trainingActive={Boolean(state.mistakeTraining?.activeSession)} onLogout={handleLogout} onStart={startRound} onOpenFriend={() => setPrimaryView('friend-create')} onOpenLibrary={() => setPrimaryView('library')} onOpenMistakes={openMistakeTraining} onOpenProgress={() => setPrimaryView('progress')} />
}

function InvalidFriendChallenge({ onExit }) {
  return <main className="shell auth-shell friend-invite-shell">
    <Header eyebrow="ТЕСТ ДЛЯ ДРУГА" />
    <Card className="auth-card">
      <p className="eyebrow">ССЫЛКА НЕ РАБОТАЕТ</p>
      <h2>Не удалось открыть тест</h2>
      <p className="auth-intro">В ссылке должны быть пять разных ситуаций из нашего банка. Попросите отправителя создать новую ссылку.</p>
      <Button type="button" className="button button-primary full-button" onClick={onExit}>На главную</Button>
    </Card>
  </main>
}

function FriendChallengeApp({ ids, onExit }) {
  const [saved] = useState(() => readFriendSessionState(ids, scenarios))
  const initialSession = saved.kind === 'valid' ? saved.session : null
  const [session, setSession] = useState(initialSession)
  const sessionRef = useRef(initialSession)
  const [corrupt, setCorrupt] = useState(saved.kind === 'corrupt')
  const [storageWarning, setStorageWarning] = useState('')
  const scenarioById = new Map(scenarios.map((item) => [item.id, item]))
  const entry = session && session.index < 5 ? session.items[session.index] : null
  const scenario = entry ? scenarioById.get(entry.scenarioId) : null

  function commit(updater) {
    const current = sessionRef.current
    const next = updater(current)
    if (!next || next === current) return
    try {
      saveFriendSession(ids, next)
      setStorageWarning('')
    } catch {
      setStorageWarning('Не удалось сохранить гостевой тест в этом браузере. Продолжайте без обновления страницы.')
    }
    sessionRef.current = next
    setSession(next)
    setCorrupt(false)
  }

  function startOver() {
    const fresh = createFriendSession(ids, scenarios)
    if (!fresh) return
    try {
      saveFriendSession(ids, fresh)
      setStorageWarning('')
    } catch {
      setStorageWarning('Не удалось сохранить гостевой тест в этом браузере. Продолжайте без обновления страницы.')
    }
    sessionRef.current = fresh
    setSession(fresh)
    setCorrupt(false)
  }

  function lockGuestAnswer(answerId) {
    commit((current) => {
      const currentEntry = current?.items[current.index]
      const currentScenario = scenarioById.get(currentEntry?.scenarioId)
      if (!currentEntry || currentEntry.answerId || currentEntry.checked || !communicationRevealed(currentScenario, currentEntry)) return current
      return updateEntry(current, current.index, (item) => ({ ...item, answerId }))
    })
  }

  function continueGuestCall() {
    commit((current) => {
      const currentEntry = current?.items[current.index]
      const currentScenario = scenarioById.get(currentEntry?.scenarioId)
      if (!currentEntry || currentEntry.answerId || currentEntry.checked || !currentScenario?.presentation?.stages) return current
      const lastIndex = currentScenario.presentation.stages.length - 1
      const revealedStageIndex = currentEntry.revealedStageIndex ?? lastIndex
      if (revealedStageIndex >= lastIndex) return current
      return updateEntry(current, current.index, (item) => ({ ...item, revealedStageIndex: revealedStageIndex + 1 }))
    })
  }

  function toggleGuestSegment(segmentId) {
    commit((current) => {
      const currentEntry = current?.items[current.index]
      if (!currentEntry?.answerId || currentEntry.checked) return current
      return updateEntry(current, current.index, (item) => {
        const selected = new Set(item.selectedSegmentIds)
        if (selected.has(segmentId)) selected.delete(segmentId)
        else selected.add(segmentId)
        return { ...item, selectedSegmentIds: [...selected] }
      })
    })
  }

  function checkGuestScenario() {
    commit((current) => {
      const currentEntry = current?.items[current.index]
      if (!currentEntry?.answerId || currentEntry.checked) return current
      const result = calculateResult(scenarioById.get(currentEntry.scenarioId), currentEntry)
      const next = updateEntry(current, current.index, (item) => ({ ...item, checked: true, result }))
      return { ...next, score: next.items.reduce((total, item) => total + (item.result?.points ?? 0), 0) }
    })
  }

  function advanceGuestScenario() {
    commit((current) => {
      const currentEntry = current?.items[current.index]
      if (!currentEntry?.checked) return current
      if (current.index < 4) return { ...current, index: current.index + 1 }
      const completed = {
        ...current,
        index: 5,
        completedAt: new Date().toISOString(),
        score: current.items.reduce((total, item) => total + (item.result?.points ?? 0), 0),
      }
      return completed
    })
  }

  if (corrupt) return <main className="shell auth-shell friend-invite-shell">
    <Header eyebrow="ТЕСТ ДЛЯ ДРУГА" />
    <Card className="auth-card">
      <p className="eyebrow">СОХРАНЕНИЕ НЕ ПРОЧИТАНО</p>
      <h2>Не удалось восстановить тест</h2>
      <p className="auth-intro">Гостевое сохранение повреждено. Данные обычных профилей не затронуты. Можно начать этот тест заново.</p>
      <Button type="button" className="button button-primary full-button" onClick={startOver}>Начать тест заново</Button>
      <Button type="button" variant="secondary" className="button button-secondary full-button" onClick={onExit}>На главную</Button>
    </Card>
  </main>

  if (!session) return <main className="shell auth-shell friend-invite-shell">
    <Header eyebrow="ТЕСТ ДЛЯ ДРУГА" />
    <Card className="auth-card">
      <p className="eyebrow">ПРИГЛАШЕНИЕ</p>
      <h2>Проверьте, как вы распознаёте мошенничество</h2>
      <p className="auth-intro">Вас ждут пять ситуаций. Выберите безопасное действие, отметьте подозрительные фразы и посмотрите разбор. Регистрация не нужна.</p>
      <Button type="button" className="button button-primary full-button" onClick={startOver}>Начать тест</Button>
      <Button type="button" variant="secondary" className="button button-secondary full-button" onClick={onExit}>На главную</Button>
    </Card>
  </main>

  if (session.index === 5) return <FriendChallengeSummary session={session} onRestart={startOver} onExit={onExit} />
  if (!entry || !scenario) return <InvalidFriendChallenge onExit={onExit} />

  return <>
    {storageWarning && <Alert role="status" className="friend-storage-warning">{storageWarning}</Alert>}
    {entry.checked
      ? <ReviewScreen scenario={scenario} entry={entry} session={session} onContinue={advanceGuestScenario} onRestart={startOver} />
      : <ScenarioScreen scenario={scenario} entry={entry} session={session} onAnswer={lockGuestAnswer} onToggle={toggleGuestSegment} onCheck={checkGuestScenario} onContinueCall={continueGuestCall} onRestart={startOver} />}
  </>
}

function FriendChallengeSummary({ session, onRestart, onExit }) {
  const correctAnswers = session.items.filter((item) => item.result?.actionCorrect).length
  return <main className="shell summary-shell friend-summary-shell">
    <Header eyebrow="ТЕСТ ЗАВЕРШЕН" />
    <Card className="summary-card"><p className="eyebrow">ВАШ РЕЗУЛЬТАТ</p><strong className="score">{session.score}<span> / 100</span></strong><p>{correctAnswers} правильных ответов из 5</p></Card>
    <Button type="button" className="button button-primary full-button" onClick={onRestart}>Пройти тест заново</Button>
    <Button type="button" variant="secondary" className="button button-secondary full-button" onClick={onExit}>На главную</Button>
  </main>
}

function Header({ profile, onLogout, eyebrow = 'ТРЕНАЖЕР МОШЕННИЧЕСКИХ СХЕМ' }) {
  return <header className={`topbar ${profile ? 'topbar-home' : 'topbar-game'}`}><span className="brand-mark"><img src={fraudMark} alt="" aria-hidden="true" /></span><div className="brand-copy"><p className="eyebrow">{eyebrow}</p><h1>Не попадись</h1></div>{profile && <div className="profile-actions"><span className="profile-name" title={profile.name}>{profile.name}</span><Button type="button" variant="secondary" className="profile-switch" onClick={onLogout}>Сменить профиль</Button></div>}</header>
}

function AuthScreen({ mode, onModeChange, onLogin, onRegister, busy, error }) {
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const migrating = mode === 'migrate'
  const registering = mode === 'register' || migrating

  function submit(event) {
    event.preventDefault()
    if (registering) onRegister(name, password)
    else onLogin(name, password)
  }

  return <main className="shell auth-shell">
    <header className="topbar auth-topbar"><span className="brand-mark"><img src={fraudMark} alt="" aria-hidden="true" /></span><div className="brand-copy"><p className="eyebrow">ЛОКАЛЬНЫЙ ПРОФИЛЬ</p><h1>Не попадись</h1></div></header>
    <Card className="auth-card">
      {!migrating && <p className="eyebrow">УЧЕБНЫЙ РЕЖИМ</p>}
      <h2>{migrating ? 'Сохраните свой прогресс' : registering ? 'Создать профиль' : 'Войти в профиль'}</h2>
      {migrating && <p className="auth-intro">В этом браузере найдена сохраненная игра. Создайте профиль, чтобы продолжить с того же места</p>}
      {!migrating && <div className="auth-mode-switch" role="group" aria-label="Действие с профилем">
        <Button type="button" variant={!registering ? 'default' : 'secondary'} aria-pressed={!registering} onClick={() => { onModeChange('login'); setPassword('') }}>Вход</Button>
        <Button type="button" variant={registering ? 'default' : 'secondary'} aria-pressed={registering} onClick={() => { onModeChange('register'); setPassword('') }}>Регистрация</Button>
      </div>}
      <form className="auth-form" onSubmit={submit}>
        <label htmlFor="profile-name">Имя профиля</label>
        <input id="profile-name" name="username" type="text" autoComplete="username" minLength={2} maxLength={32} value={name} onChange={(event) => setName(event.target.value)} required />
        <label htmlFor="profile-password">Пароль</label>
        <input id="profile-password" name="password" type="password" autoComplete={registering ? 'new-password' : 'current-password'} minLength={registering ? 8 : undefined} maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} required />
        {error && <Alert variant="destructive" className="auth-error" role="alert">{error}</Alert>}
        <Button type="submit" className="button button-primary auth-submit" disabled={busy}>{busy ? 'Подождите…' : migrating ? 'Сохранить прогресс и продолжить' : registering ? 'Создать профиль' : 'Войти'}</Button>
      </form>
      <p className="auth-disclaimer">Это локальный учебный профиль. Используйте пароль, который не применяете в других сервисах</p>
    </Card>
  </main>
}

function WeaknessCards({ stats, emptyMessage = 'Статистика появится после прохождения ситуаций.' }) {
  const category = stats.categoryLeaders.map((item) => item.name).join(', ')
  const trigger = stats.triggerLeaders.map((item) => item.name).join(', ')
  if (!stats.completedScenarioCount) {
    return emptyMessage ? <Alert className="neutral-note">{emptyMessage}</Alert> : null
  }
  if (!category && !trigger) {
    return <Alert className="neutral-note">Ошибок пока нет</Alert>
  }
  return <div className="weakness-grid">
    <Card className="weakness-card">
      <div className="weakness-label"><span>Где чаще ошибаетесь</span><StatHelp label="Где чаще ошибаетесь">Здесь показаны темы ситуаций, в которых вы чаще выбирали неправильные действия.</StatHelp></div>
      <strong>{category || 'Пока не выявлена'}</strong>
    </Card>
    <Card className="weakness-card">
      <div className="weakness-label"><span>На что чаще попадаетесь</span><StatHelp label="На что чаще попадаетесь">Это психологические приемы: мошенники давят на страх, создают срочность, вызывают доверие и используют другие эмоции и мотивы, чтобы повлиять на решение.</StatHelp></div>
      <strong>{trigger || 'Пока не выявлен'}</strong>
    </Card>
  </div>
}

function StatHelp({ label, children }) {
  return <Popover>
    <PopoverTrigger className="stats-info-trigger" aria-label={`Подсказка: ${label}`}>ⓘ</PopoverTrigger>
    <PopoverContent className="stats-info-popover" aria-label={`Подсказка: ${label}`} side="bottom" align="start">{children}</PopoverContent>
  </Popover>
}

function MistakeTrainingScreen({ profile, onLogout, queue, activeSession, lastSessionSummary, scenarioById, onStart, onContinue, onBack }) {
  const queueKey = queue.map((scenario) => scenario.id).join('|')
  const [selectedIds, setSelectedIds] = useState(() => queue.map((scenario) => scenario.id))

  useEffect(() => {
    if (!activeSession) setSelectedIds(queue.map((scenario) => scenario.id))
  }, [queueKey, activeSession])

  const activeProgress = activeSession ? `${Math.min(activeSession.index + 1, activeSession.items.length)} из ${activeSession.items.length}` : null
  const selectedCount = selectedIds.filter((id) => queue.some((scenario) => scenario.id === id)).length
  const toggleSelected = (scenarioId) => setSelectedIds((current) => current.includes(scenarioId)
    ? current.filter((id) => id !== scenarioId)
    : [...current, scenarioId])

  return <main className="shell mistake-training-shell">
    <Header eyebrow="ПЕРСОНАЛЬНАЯ ТРЕНИРОВКА" profile={profile} onLogout={onLogout} />
    <div className="mistake-training-heading">
      <Button type="button" variant="ghost" className="mistake-back-button" onClick={onBack}>← На главную</Button>
      <p className="eyebrow">ПОВТОРЕНИЕ СИТУАЦИЙ</p>
      <h2>Работа над ошибками</h2>
      <p>Вернись к ситуациям, где раньше выбрал рискованное действие.</p>
    </div>

    {activeSession && <section className="mistake-resume-panel" aria-label="Незавершенная тренировка">
      <div><span className="eyebrow">ТРЕНИРОВКА НЕ ЗАВЕРШЕНА</span><strong>Ситуация {activeProgress}</strong></div>
      <Button type="button" className="button button-primary" onClick={onContinue}>Продолжить тренировку</Button>
      <p>Текущая попытка и уже проверенные ответы сохранены.</p>
    </section>}

    {lastSessionSummary && <section className="mistake-session-summary" aria-label="Итог последней тренировки">
      <h3>Результат последней тренировки</h3>
      {lastSessionSummary.correctedScenarioIds.length > 0 && <div><strong>Ошибка исправлена</strong><ul>{lastSessionSummary.correctedScenarioIds.map((id) => <li key={id}>{scenarioById.get(id)?.title ?? id}</li>)}</ul></div>}
      {lastSessionSummary.remainingScenarioIds.length > 0 && <div><strong>Нужно повторить</strong><ul>{lastSessionSummary.remainingScenarioIds.map((id) => <li key={id}>{scenarioById.get(id)?.title ?? id}</li>)}</ul></div>}
      {!lastSessionSummary.correctedScenarioIds.length && !lastSessionSummary.remainingScenarioIds.length && <p>В тренировке не было проверенных ответов.</p>}
    </section>}

    <section className="mistake-queue-section" aria-labelledby="mistake-queue-title">
      <div className="mistake-queue-heading">
        <div><p className="eyebrow">ОЧЕРЕДЬ ПОВТОРЕНИЯ</p><h3 id="mistake-queue-title">{situationCountLabel(queue.length)}</h3></div>
        <span className="mistake-count-badge">{queue.length}</span>
      </div>
      {queue.length === 0 ? <div className="mistake-empty-state">
        <span className="mistake-empty-mark" aria-hidden="true">✓</span>
        <h3>Ошибок для повтора пока нет</h3>
        <p>Если в обычном раунде выбрать рискованное действие, ситуация появится здесь.</p>
      </div> : <>
        <p className="mistake-select-hint">Выбери одну или несколько ситуаций либо запусти всю очередь.</p>
        <div className="mistake-queue-list">
          {queue.map((scenario) => {
            const checked = selectedIds.includes(scenario.id)
            return <label className={`mistake-queue-item${checked ? ' is-selected' : ''}`} key={scenario.id}>
              <input type="checkbox" checked={checked} disabled={Boolean(activeSession)} onChange={() => toggleSelected(scenario.id)} />
              <span className="mistake-queue-item-copy"><strong>{scenario.title}</strong><small>{scenario.category}</small></span>
              <span className="mistake-pending-label">Нужно повторить</span>
            </label>
          })}
        </div>
        {!activeSession && <div className="mistake-start-actions">
          <Button type="button" className="button button-primary" onClick={() => onStart(selectedIds)} disabled={!selectedCount}>Начать выбранные · {selectedCount}</Button>
          {selectedCount !== queue.length && <Button type="button" variant="secondary" className="button button-secondary" onClick={() => onStart(queue.map((scenario) => scenario.id))}>Вся очередь · {queue.length}</Button>}
        </div>}
      </>}
    </section>
    <p className="mistake-training-note">Тренировка сохраняется отдельно и не меняет счет или статистику обычных раундов.</p>
  </main>
}

function HomeScreen({ state, stats, unavailableCategories, profile, learnedScenarioIds, scenarioCount, mistakeCount, trainingActive, onLogout, onStart, onOpenFriend, onOpenLibrary, onOpenMistakes, onOpenProgress }) {
  const totalRounds = state.completedRounds.length
  const bestScore = totalRounds ? Math.max(...state.completedRounds.map((round) => round.score)) : null
  const canStart = Boolean(state.activeSession) || unavailableCategories.length === 0
  return <main className="shell home-shell">
    <Header eyebrow="ИГРА-ТРЕНАЖЕР" profile={profile} onLogout={onLogout} />
    <section className="home-hero" aria-labelledby="home-title">
      <h2 id="home-title">Не дай себя обмануть</h2>
      <p className="home-hero-copy">Учись распознавать мошенничество на жизненных ситуациях, основанных на подтвержденных схемах.</p>
    </section>
    <section className="home-game-section" aria-label="Игровой раунд">
      <div className="home-game-block">
        <div className="home-game-copy">
          <h3>Переходим к практике</h3>
          <p className="home-game-description">Пять ситуаций из реальной жизни. Решение за тобой.</p>
        </div>
        <svg className="home-game-icon" viewBox="0 0 48 48" fill="none" aria-hidden="true">
          <path d="M5 24s6.8-12 19-12 19 12 19 12-6.8 12-19 12S5 24 5 24Z" stroke="currentColor" strokeWidth="2.4" strokeLinejoin="round" />
          <circle cx="24" cy="24" r="6.2" stroke="currentColor" strokeWidth="2.4" />
          <path d="M4 9V5h8M44 9V5h-8M4 39v4h8m32-4v4h-8" stroke="#E99A72" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <Button type="button" className="button home-start-button" onClick={onStart} disabled={!canStart}>
          {state.activeSession ? 'Продолжить раунд' : 'Начать раунд'}
        </Button>
        {!canStart && <Alert variant="destructive" className="availability-note">Раунд пока недоступен. Не хватает проверенных сценариев для категорий: {unavailableCategories.join(', ')}.</Alert>}
      </div>
    </section>
    <section className="home-library-section" aria-label="Архив махинаций">
      <Button type="button" variant="outline" className="home-library-tile" onClick={onOpenLibrary} aria-label={`Открыть архив махинаций. Изучено ${learnedScenarioIds.size} из ${scenarioCount}`}>
        <svg className="home-library-icon" viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <path d="M5.5 9.5h8l2.4 2.5h10.6v13.2H5.5z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
          <path d="M5.5 12h21l-2.1 12.2H7.6z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
          <path d="M12 17h8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
        <span className="home-library-copy"><strong>Архив махинаций</strong><small>Изучено {learnedScenarioIds.size} из {scenarioCount}</small></span>
        <svg className="home-library-arrow" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M4 10h11m-4-4 4 4-4 4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </Button>
    </section>
    <section className="home-mistake-section" aria-label="Работа над ошибками">
      <Button type="button" variant="outline" className="home-mistake-tile" onClick={onOpenMistakes} aria-label={`Открыть работу над ошибками. ${situationCountLabel(mistakeCount)} для повтора`}>
        <span className="home-mistake-icon" aria-hidden="true">↻</span>
        <span className="home-mistake-copy"><strong>Работа над ошибками</strong><small>{trainingActive ? 'Тренировка сохранена · продолжить' : `${situationCountLabel(mistakeCount)} для повтора`}</small></span>
        <svg className="home-library-arrow" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M4 10h11m-4-4 4 4-4 4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </Button>
    </section>
    <section className="home-progress-link-section" aria-label="Мой прогресс">
      <Button type="button" variant="outline" className="home-progress-link" onClick={onOpenProgress}>
        <span className="home-progress-link-icon" aria-hidden="true">↗</span>
        <span><strong>Мой прогресс</strong><small>Результаты и история обучения</small></span>
        <span className="home-progress-link-arrow" aria-hidden="true">→</span>
      </Button>
    </section>
    <section className="home-progress-link-section" aria-label="Тест для друга">
      <Button type="button" variant="outline" className="home-progress-link" onClick={onOpenFriend}>
        <span className="home-progress-link-icon" aria-hidden="true">↗</span>
        <span><strong>Создать тест для друга</strong><small>Выберите ситуации для отдельного прохождения</small></span>
        <span className="home-progress-link-arrow" aria-hidden="true">→</span>
      </Button>
    </section>
    <section className="home-progress" aria-labelledby="home-progress-title">
      <div className="home-progress-heading">
        <h2 id="home-progress-title">Твой прогресс</h2>
        <svg className="home-progress-icon" viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <path d="M6 25V18m10 7V11m10 14V6" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />
          <path d="M3 28h26" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      </div>
      <div className="home-progress-metrics" aria-label="Показатели прогресса">
        <div className="home-progress-metric home-progress-metric-rounds"><strong>{totalRounds}</strong><span>раундов пройдено</span></div>
        <div className="home-progress-metric home-progress-metric-best"><strong>{bestScore ?? '—'}</strong><span>лучший результат</span></div>
      </div>
      {totalRounds === 0 && <p className="home-progress-empty">Пройди первый раунд, чтобы увидеть свои результаты.</p>}
      <WeaknessCards stats={stats} emptyMessage={null} />
    </section>
    <FraudStatisticsCard />
    <p className="local-note">Результаты сохраняются в этом браузере.</p>
  </main>
}

function FraudStatisticsCard() {
  const count = fraudStatistics.indicators.unauthorizedOperations.value
  const volumeBillions = fraudStatistics.indicators.unauthorizedOperationsVolume.value / 1_000_000
  const volumeText = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 }).format(volumeBillions)
  const countText = new Intl.NumberFormat('ru-RU').format(count)
  const fetchedDate = new Intl.DateTimeFormat('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(fraudStatistics.source.fetchedAt))

  return <section className="home-cbr-block" aria-labelledby="fraud-stats-title">
    <div className="fraud-stats-heading">
      <p className="eyebrow">ПО ДАННЫМ БАНКА РОССИИ</p>
      <span className="fraud-stats-period">{fraudStatistics.source.period}</span>
    </div>
    <h2 id="fraud-stats-title">Мошенничество в цифрах</h2>
    <div className="fraud-stats-primary">
      <strong>{volumeText} млрд ₽</strong>
      <span>объем операций без добровольного согласия клиентов</span>
    </div>
    <p className="fraud-stats-count">{countText} операций за отчетный период</p>
    <div className="fraud-stats-footer">
      <a href={fraudStatistics.source.url} target="_blank" rel="noreferrer">Отчет Банка России ↗</a>
      <span>Данные получены {fetchedDate}</span>
    </div>
    <p className="fraud-stats-note">Отчетные данные могут уточняться.</p>
  </section>
}

function ScenarioScreen({ scenario, entry, session, onAnswer, onToggle, onCheck, onContinueCall, onRestart }) {
  const answer = scenario.options.find((option) => option.id === entry.answerId)
  const scenarioFormat = getScenarioFormat(scenario)
  const stepwise = scenario.presentation?.revealMode === 'stepwise'
  const legacyFullyRevealed = stepwise && entry.revealedStageIndex === undefined
  const revealedStageIndex = legacyFullyRevealed ? scenario.presentation.stages.length - 1 : (entry.revealedStageIndex ?? 0)
  const visibleMessageIds = scenario.presentation?.revealMode === 'all'
    ? new Set(scenario.messages.map((message) => message.id))
    : new Set((scenario.presentation?.stages ?? []).slice(0, revealedStageIndex + 1).flatMap((stage) => stage.messageIds))
  const visibleMessages = scenario.schemaVersion === 2 ? scenario.messages.filter((message) => visibleMessageIds.has(message.id)) : scenario.messages
  const fullyRevealed = communicationRevealed(scenario, entry)
  const showCall = scenarioFormat === 'call'
  const interactive = Boolean(entry.answerId) && fullyRevealed
  const renderSegment = (segment) => {
    const selected = entry.selectedSegmentIds.includes(segment.id)
    return interactive ? <span key={segment.id} className={`text-segment ${selected ? 'is-selected' : ''}`} role="button" aria-pressed={selected} tabIndex={0} data-segment-id={segment.id} onClick={() => onToggle(segment.id)} onKeyDown={(event) => handleSegmentKeyDown(event, segment.id, onToggle)}>{segment.text}</span> : <span key={segment.id}>{segment.text}</span>
  }
  const renderVisual = (visual) => {
    const selected = entry.selectedSegmentIds.includes(visual.id)
    return interactive
      ? <button type="button" key={visual.id} className={`visual-cue-select ${selected ? 'is-selected' : ''}`} aria-pressed={selected} data-segment-id={visual.id} onClick={() => onToggle(visual.id)}>{visual.label}</button>
      : <span key={visual.id} className="visual-cue-static">{visual.label}</span>
  }
  return <main className="shell scenario-shell">
    <Header />
    {onRestart && <Button type="button" variant="ghost" className="friend-challenge-restart" onClick={onRestart}>Начать тест заново</Button>}
    <div className="round-progress-row"><span className="round-progress-label">Ситуация {session.index + 1} из {session.items.length}</span><Progress className="progress-track" value={((session.index + 1) / session.items.length) * 100} aria-label={`Ситуация ${session.index + 1} из ${session.items.length}`} /></div>
    <div className="scenario-meta"><Badge className="category-pill">{scenario.category}</Badge></div>
    {showCall && <CallIncomingView scenario={scenario} messages={visibleMessages} renderSegment={renderSegment} renderVisual={renderVisual} />}
    {!showCall && <>
      <Card className="scenario-card scenario-title-card"><p className="eyebrow">СИТУАЦИЯ</p><h2>{scenario.title}</h2></Card>
      <CommunicationView scenario={scenario} messages={visibleMessages} renderSegment={renderSegment} renderVisual={renderVisual} />
    </>}
    {scenario.schemaVersion === 2 && !fullyRevealed && !entry.answerId && <Button type="button" className="button button-primary full-button" onClick={onContinueCall}>Продолжить</Button>}
    {fullyRevealed && !entry.answerId ? <section className="section-block answer-block"><h2>Как поступите?</h2><div className="option-list">{scenario.options.map((option) => <Button type="button" variant="outline" className="option-button" key={option.id} onClick={() => onAnswer(option.id)}><span className="option-dot" aria-hidden="true" /><span className="option-text">{option.text}</span></Button>)}</div></section> : entry.answerId && fullyRevealed ? <section className="section-block flag-block"><p className="eyebrow">ВАШ ВЫБОР ЗАФИКСИРОВАН</p><p className="locked-answer">{answer?.text}</p><h2>Нажмите на фразы, которые кажутся подозрительными.</h2><Button type="button" className="button button-primary" onClick={onCheck}>Проверить</Button></section> : null}
  </main>
}

function ReviewScreen({ scenario, entry, session, training = false, onContinue, onRestart }) {
  const [activeSegmentId, setActiveSegmentId] = useState(null)
  const explanationPanelRef = useRef(null)
  const activeSegmentRef = useRef(null)
  const result = entry.result
  const answer = scenario.options.find((option) => option.id === entry.answerId)
  const reviewCommunicationHeading = {
    call: 'РАСШИФРОВКА РАЗГОВОРА',
    messenger: 'ПЕРЕПИСКА В МЕССЕНДЖЕРЕ',
    sms: 'SMS-СООБЩЕНИЕ',
    listing: 'ОБЪЯВЛЕНИЕ',
    physical: 'ФИЗИЧЕСКИЙ ПРЕДМЕТ',
    mixed: 'SMS И ПОСЛЕДУЮЩИЙ ЗВОНОК',
  }[getScenarioFormat(scenario)] ?? 'СООБЩЕНИЕ ИЗ СИТУАЦИИ'
  const triggerExplanations = {
    страх: 'Ощущение опасности может подтолкнуть действовать сразу, не проверив, кто обратился и можно ли подтвердить его слова.',
    срочность: 'Вас торопят, чтобы вы не успели обдумать решение и попасть на уловку.',
    доверие: 'Знакомый голос или близкие отношения могут снизить осторожность; важную просьбу все равно стоит проверить другим способом.',
    рутина: 'Привычная ситуация, например доставка или покупка, может отвлечь внимание от опасной просьбы.',
    жадность: 'Обещание легкого заработка или большой выгоды может отвлечь от условий, рисков и того, куда на самом деле пойдут деньги.',
    авторитет: 'Должность или ссылка на официальную организацию могут побудить подчиниться; сами по себе они не подтверждают личность собеседника.',
  }
  const triggerExplanation = scenario.triggerExplanation || triggerExplanations[scenario.trigger]
  const statusText = (segmentId) => {
    if (result.found.includes(segmentId)) return 'Найдено'
    if (result.missed.includes(segmentId)) return 'Пропущено'
    if (result.incorrect.includes(segmentId)) return 'Отмечено лишнее'
    return ''
  }
  const feedbackSegments = scenario.messages.flatMap((message) => [...(message.segments ?? []), ...(message.visuals ?? [])])
    .map((segment) => ({ segment, status: statusText(segment.id) }))
    .filter(({ status }) => status)
  const activeFeedback = feedbackSegments.find(({ segment }) => segment.id === activeSegmentId)

  useEffect(() => {
    if (!activeFeedback || !explanationPanelRef.current) return
    const panelBounds = explanationPanelRef.current.getBoundingClientRect()
    if (panelBounds.top < 0 || panelBounds.bottom > window.innerHeight) {
      const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      explanationPanelRef.current.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'nearest' })
    }
  }, [activeSegmentId, activeFeedback])

  function toggleExplanation(segmentId, target) {
    activeSegmentRef.current = target
    setActiveSegmentId((currentId) => currentId === segmentId ? null : segmentId)
  }

  function closeExplanation() {
    setActiveSegmentId(null)
    activeSegmentRef.current?.focus()
  }

  function renderReviewSegment(segment) {
    const status = statusText(segment.id)
    if (!status) return <span key={segment.id}>{segment.text}</span>
    const isActive = activeSegmentId === segment.id
    const statusClass = result.found.includes(segment.id) ? 'flag-found' : result.missed.includes(segment.id) ? 'flag-missed' : 'flag-wrong'
    return <span key={segment.id} className={`review-segment ${statusClass}${isActive ? ' is-active' : ''}`} role="button" tabIndex={0} aria-label={`${status}: ${segment.text.trim()}. Показать объяснение`} aria-expanded={isActive} aria-controls="review-explanation-panel" data-review-segment-id={segment.id} onClick={(event) => toggleExplanation(segment.id, event.currentTarget)} onKeyDown={(event) => {
      if (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'Spacebar') return
      event.preventDefault()
      if (event.repeat) return
      toggleExplanation(segment.id, event.currentTarget)
    }}>{segment.text}</span>
  }

  function renderReviewVisual(visual) {
    const status = statusText(visual.id)
    if (!status) return <span key={visual.id} className="visual-cue-static">{visual.label}</span>
    const isActive = activeSegmentId === visual.id
    const statusClass = result.found.includes(visual.id) ? 'flag-found' : result.missed.includes(visual.id) ? 'flag-missed' : 'flag-wrong'
    return <button type="button" key={visual.id} className={`visual-cue-select review-visual-cue ${statusClass}${isActive ? ' is-active' : ''}`} aria-pressed={isActive} aria-label={`${status}: ${visual.label}. Показать объяснение`} onClick={(event) => toggleExplanation(visual.id, event.currentTarget)}>{visual.label}</button>
  }

  return <main className="shell review-shell">
    <Header eyebrow="РАЗБОР СИТУАЦИИ" />
    {onRestart && <Button type="button" variant="ghost" className="friend-challenge-restart" onClick={onRestart}>Начать тест заново</Button>}
    <div className="round-progress-row">
      <span className="round-progress-label">Ситуация {session.index + 1} из {session.items.length}</span>
      <Progress className="progress-track" value={((session.index + 1) / session.items.length) * 100} aria-label={`Ситуация ${session.index + 1} из ${session.items.length}`} />
    </div>
    <section className={`review-result-block${training ? ' training-result-block' : ''}`} aria-label="Результат выбранного действия">
      <Alert variant={result.actionCorrect ? 'default' : 'destructive'} className={`verdict-card ${result.actionCorrect ? 'verdict-good' : 'verdict-warn'}`}>
        <span className="verdict-icon" aria-hidden="true">{result.actionCorrect ? '✓' : '!'}</span>
        <div className="verdict-copy"><p className="eyebrow">{training ? (result.actionCorrect ? 'Ошибка исправлена' : 'Нужно повторить') : (result.actionCorrect ? 'Безопасный выбор' : 'Этот вариант может быть опасен')}</p><h2>{training ? 'Без начисления очков' : result.actionCorrect ? '+20 очков' : '0 очков'}</h2></div>
      </Alert>
      {training && <p className="training-review-note">{result.actionCorrect ? 'В этой попытке ты выбрал безопасное действие.' : 'Ситуация остается в очереди, чтобы вернуться к ней позже.'}</p>}
      {!result.actionCorrect && answer?.explanation && <div className="answer-rationale rationale-warn" aria-label="Почему выбранный вариант рискован">
        <p>{answer.explanation}</p>
      </div>}
    </section>
    <section className="review-message-block" aria-labelledby="review-message-title">
      <h2 className="review-scenario-title">{scenario.title}</h2>
      <p className="eyebrow" id="review-message-title">{reviewCommunicationHeading}</p>
      <div className="review-interaction-hint" id="review-interaction-hint">
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M7 11V5.8a1.7 1.7 0 0 1 3.4 0V10" /><path d="M10.4 9.2V4.7a1.7 1.7 0 0 1 3.4 0V10" /><path d="M13.8 9.2V6.1a1.7 1.7 0 0 1 3.4 0v7.1c0 4.1-2.4 6.8-6.4 6.8h-.5c-2 0-3.4-.9-4.4-2.6l-2-3.4a1.7 1.7 0 0 1 2.9-1.7L8 14" /></svg>
        <span><strong>Нажми на подсвеченные фразы</strong><span>Узнай, почему они подозрительны или были отмечены ошибочно.</span></span>
      </div>
      <CommunicationView scenario={scenario} messages={scenario.messages} review renderSegment={renderReviewSegment} renderVisual={renderReviewVisual} />
      {activeFeedback && <section className={`review-explanation-panel ${result.found.includes(activeFeedback.segment.id) ? 'flag-found' : result.missed.includes(activeFeedback.segment.id) ? 'flag-missed' : 'flag-wrong'}`} id="review-explanation-panel" ref={explanationPanelRef} aria-label={`Объяснение: ${activeFeedback.status}`} aria-live="polite">
        <div className="review-explanation-heading">
          <span className="explanation-panel-title">Объяснение фразы</span>
          <span className="explanation-status">{activeFeedback.status}</span>
          <Button type="button" variant="ghost" size="sm" className="explanation-close" onClick={closeExplanation}>Закрыть объяснение</Button>
        </div>
        <p>{activeFeedback.segment.explanation}</p>
      </section>}
    </section>
    <section className="review-explanation-area" aria-label="Результат поиска фраз">
      <ul className="legend review-flag-counts" aria-label="Результаты поиска фраз">
        <li><i className="legend-found" />Найдено: {result.found.length}</li>
        <li><i className="legend-missed" />Пропущено: {result.missed.length}</li>
        <li><i className="legend-wrong" />Отмечено лишнее: {result.incorrect.length}</li>
      </ul>
    </section>
    <Card className="review-support">
      <div className="support-row trigger-row"><p className="eyebrow">ПРИЕМ В ЭТОЙ СИТУАЦИИ</p><strong>{scenario.trigger}</strong><p>{triggerExplanation}</p></div>
      <div className="support-row safe-action"><p className="eyebrow">БЕЗОПАСНОЕ ДЕЙСТВИЕ</p><p>{scenario.rightAction}</p></div>
      <div className="support-row source-row"><p className="eyebrow">ИСТОЧНИК</p><ScenarioSources scenario={scenario} /></div>
    </Card>
    <Button type="button" className="button button-primary full-button" onClick={onContinue}>{training ? session.index === session.items.length - 1 ? 'Завершить тренировку' : 'Следующая ситуация' : session.index === session.items.length - 1 ? 'К итогу раунда' : 'Следующий сценарий'}</Button>
  </main>
}

function SummaryScreen({ round, stats, onAgain, onHome }) {
  const correctAnswers = round.items.filter((item) => item.result?.actionCorrect).length
  return <main className="shell summary-shell">
    <Header eyebrow="РАУНД ЗАВЕРШЕН" />
    <Card className="summary-card"><p className="eyebrow">ВАШ РЕЗУЛЬТАТ</p><strong className="score">{round.score}<span> / 100</span></strong><p>{correctAnswers} правильных ответов из 5</p></Card>
    <section className="section-block"><p className="eyebrow">ЧТО ТРЕНИРОВАТЬ ДАЛЬШЕ</p><WeaknessCards stats={stats} /></section>
    <Button type="button" className="button button-primary full-button" onClick={onAgain}>Сыграть еще</Button>
    <Button type="button" variant="secondary" className="button button-secondary full-button" onClick={onHome}>На главную</Button>
  </main>
}

export default App
