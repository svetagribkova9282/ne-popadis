import { useMemo, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { SCENARIO_CATEGORIES } from '../../data/scenario-schema.js'
import { getLibraryWarningItems } from '../../library/library.js'
import { ScenarioSources } from '../common/ScenarioSources.jsx'

export function LibraryScreen({ scenarios, learnedScenarioIds, profile, onLogout, onBack }) {
  const [activeCategory, setActiveCategory] = useState('Все темы')
  const [selectedScenarioId, setSelectedScenarioId] = useState(null)
  const selectedScenario = scenarios.find((item) => item.id === selectedScenarioId)
  const scenarioGroups = useMemo(() => {
    const categories = activeCategory === 'Все темы' ? SCENARIO_CATEGORIES : [activeCategory]
    return categories.map((category) => ({
      category,
      scenarios: scenarios.filter((item) => item.category === category),
    }))
  }, [scenarios, activeCategory])
  const learnedCount = scenarios.filter((item) => learnedScenarioIds.has(item.id)).length

  return <main className="shell library-shell">
    <header className="library-topbar">
      <Button type="button" variant="secondary" className="library-back" onClick={selectedScenario ? () => setSelectedScenarioId(null) : onBack}>
        {selectedScenario ? '← К схемам' : '← На главную'}
      </Button>
      <div className="library-profile">
        <span className="library-profile-name" title={profile.name}>{profile.name}</span>
        <Button type="button" variant="ghost" className="library-profile-switch" onClick={onLogout}>Сменить профиль</Button>
      </div>
    </header>

    <section className="library-intro" aria-labelledby="library-title">
      <p className="eyebrow">ЛИЧНАЯ КОЛЛЕКЦИЯ</p>
      <h1 id="library-title">Архив махинаций</h1>
      <p className="library-subtitle">Знакомься со схемами в игре и возвращайся к ним в архиве</p>
      <p className="library-count" aria-live="polite"><strong>Изучено {learnedCount} из {scenarios.length}</strong></p>
    </section>

    {selectedScenario ? <LibraryDetail
      scenario={selectedScenario}
      learned={learnedScenarioIds.has(selectedScenario.id)}
    /> : <>
      <nav className="library-filters" aria-label="Фильтр по категориям">
        {['Все темы', ...SCENARIO_CATEGORIES].map((category) => <Button
          key={category}
          type="button"
          variant={activeCategory === category ? 'default' : 'outline'}
          className={`library-filter${activeCategory === category ? ' is-active' : ''}`}
          aria-pressed={activeCategory === category}
          onClick={() => setActiveCategory(category)}
        >{category}</Button>)}
      </nav>
      <section className="library-list" aria-label="Схемы мошенничества">
        {scenarioGroups.map(({ category, scenarios: categoryScenarios }) => <section className="library-category-group" key={category} aria-label={category}>
          <div className="library-list-heading"><h2>{category}</h2><span>{categoryScenarios.length}</span></div>
          {categoryScenarios.map((scenario) => {
            const learned = learnedScenarioIds.has(scenario.id)
            return <button
              type="button"
              className={`library-scenario-row${learned ? '' : ' is-locked'}`}
              key={scenario.id}
              onClick={learned ? () => setSelectedScenarioId(scenario.id) : undefined}
              disabled={!learned}
              aria-label={`${scenario.title}. ${learned ? 'Изучено' : 'Не изучено, сначала пройдите ситуацию в тренажере'}`}
            >
              <span className="library-row-copy">
                <strong>{scenario.title}</strong>
                {learned
                  ? <small>{scenario.library.summary}</small>
                  : <small className="library-locked-hint">Пройди ситуацию, чтобы открыть</small>}
              </span>
              <Badge className={`library-status${learned ? ' is-learned' : ''}`}>
                {!learned && <svg className="library-lock-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.25 6V4.75a3.75 3.75 0 0 1 7.5 0V6M3.5 6h9v7h-9z" /></svg>}
                {learned ? 'Изучено' : 'Не изучено'}
              </Badge>
            </button>
          })}
        </section>)}
      </section>
    </>}
  </main>
}

function LibraryDetail({ scenario, learned }) {
  if (!learned) return null
  const warningItems = getLibraryWarningItems(scenario)
  return <article className="library-detail" aria-labelledby="library-scenario-title">
    <div className="library-detail-heading">
      <Badge className="category-pill">{scenario.category}</Badge>
      <Badge className={`library-status${learned ? ' is-learned' : ''}`}>{learned ? 'Изучено' : 'Не изучено'}</Badge>
      <h2 id="library-scenario-title">{scenario.title}</h2>
      <p>{scenario.library.summary}</p>
    </div>

    <section className="library-detail-section">
      <h3>Как работает схема</h3>
      <p>{scenario.library.howItWorks}</p>
    </section>

    <section className="library-detail-section">
      <h3>Признаки опасности</h3>
      <ul className="library-warning-list">
        {warningItems.map((item) => <li key={item.id}>
          <strong>{item.type === 'visual' ? item.label : item.text.trim()}</strong>
          <p>{item.explanation}</p>
        </li>)}
      </ul>
    </section>

    <section className="library-detail-section library-outcome-section">
      <div>
        <h3>Возможные последствия</h3>
        <p>{scenario.library.consequences}</p>
      </div>
      <div>
        <h3>Безопасное действие</h3>
        <p>{scenario.rightAction}</p>
      </div>
    </section>

    <footer className="library-source">
      <p className="eyebrow">{scenario.sourceVerified ? 'ПРОВЕРЕННЫЙ ИСТОЧНИК' : 'ИСТОЧНИК ТРЕБУЕТ ПРОВЕРКИ'}</p>
      <ScenarioSources scenario={scenario} />
      {!scenario.sourceUrl && !scenario.supportingSources?.length && <span>{scenario.sourceTitle || 'Источник не указан'}</span>}
    </footer>
  </article>
}
