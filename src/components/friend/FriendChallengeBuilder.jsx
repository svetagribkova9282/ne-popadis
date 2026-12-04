import { useState } from 'react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { createFriendChallengeUrl } from '../../game/friendChallenge.js'

const SELECTION_LIMIT = 5

export function FriendChallengeBuilder({ scenarios, onBack }) {
  const [selectedIds, setSelectedIds] = useState([])
  const [challengeUrl, setChallengeUrl] = useState('')
  const [copyStatus, setCopyStatus] = useState('')

  function toggleScenario(scenarioId) {
    setSelectedIds((current) => {
      if (current.includes(scenarioId)) return current.filter((id) => id !== scenarioId)
      if (current.length >= SELECTION_LIMIT) return current
      return [...current, scenarioId]
    })
    setChallengeUrl('')
    setCopyStatus('')
  }

  function createLink() {
    const url = createFriendChallengeUrl(selectedIds, scenarios, window.location.origin, window.location.pathname)
    if (!url) {
      setChallengeUrl('')
      setCopyStatus('Не удалось создать ссылку. Проверьте выбранные ситуации и попробуйте ещё раз.')
      return
    }
    setChallengeUrl(url)
    setCopyStatus('')
  }

  async function copyLink() {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard API недоступен')
      await navigator.clipboard.writeText(challengeUrl)
      setCopyStatus('Ссылка скопирована.')
    } catch {
      setCopyStatus('Не удалось скопировать ссылку. Вы можете выделить и скопировать её вручную.')
    }
  }

  const atLimit = selectedIds.length === SELECTION_LIMIT

  return <main className="shell library-shell friend-challenge-shell">
    <header className="library-topbar">
      <Button type="button" variant="secondary" className="library-back" onClick={onBack}>← Назад</Button>
    </header>

    <section className="library-intro" aria-labelledby="friend-challenge-title">
      <p className="eyebrow">ТЕСТ ДЛЯ ДРУГА</p>
      <h1 id="friend-challenge-title">Составьте тест для друга</h1>
      <p className="library-subtitle">Выберите пять ситуаций. Порядок выбора станет порядком прохождения.</p>
      <p className="library-count" aria-live="polite"><strong>Выбрано: {selectedIds.length} из {SELECTION_LIMIT}</strong></p>
    </section>

    <section className="library-list friend-challenge-list" aria-label="Ситуации для теста">
      {scenarios.map((scenario) => {
        const selected = selectedIds.includes(scenario.id)
        const disabled = !selected && atLimit
        return <button
          key={scenario.id}
          type="button"
          className={`library-scenario-row friend-challenge-row${selected ? ' is-selected' : ''}`}
          aria-pressed={selected}
          aria-label={`${scenario.title}. ${scenario.category}`}
          disabled={disabled}
          onClick={() => toggleScenario(scenario.id)}
        >
          <span className="library-row-copy">
            <strong>{scenario.title}</strong>
            <small>{scenario.category}</small>
          </span>
          <span className="friend-challenge-selection" aria-hidden="true">{selected ? '✓ Выбрано' : disabled ? 'Лимит' : 'Выбрать'}</span>
        </button>
      })}
    </section>

    <div className="friend-challenge-actions">
      <Button type="button" className="button button-primary" onClick={createLink} disabled={selectedIds.length !== SELECTION_LIMIT}>
        Получить ссылку
      </Button>
    </div>

    {challengeUrl && <section className="friend-challenge-result" aria-labelledby="friend-link-title">
      <h2 id="friend-link-title">Ссылка для друга</h2>
      <label className="friend-challenge-url-label" htmlFor="friend-challenge-url">Скопируйте ссылку или отправьте её другу</label>
      <input id="friend-challenge-url" className="friend-challenge-url" type="url" readOnly value={challengeUrl} onFocus={(event) => event.target.select()} />
      <Button type="button" variant="secondary" onClick={copyLink}>Скопировать</Button>
      {copyStatus && <p className={`friend-challenge-copy-status${copyStatus.startsWith('Не удалось') ? ' is-error' : ''}`} role="status">{copyStatus}</p>}
    </section>}
    {!challengeUrl && copyStatus && <Alert variant="destructive" className="friend-challenge-error">{copyStatus}</Alert>}
  </main>
}
