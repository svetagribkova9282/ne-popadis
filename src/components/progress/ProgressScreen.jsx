import { Button } from '@/components/ui/button'
import { CATEGORY_ORDER } from '../../game/game.js'
import { formatCompletedAt } from '../../progress/progress.js'
import fraudMark from '../../assets/fraud-mark.svg'

function formatRate(item) {
  if (!item.attempts) return 'Нет данных'
  return `${Math.round(item.ratio * 100)}% · ${item.errors} из ${item.attempts}`
}

function ScoreTrend({ rounds }) {
  const scores = rounds.map((round, index) => Number.isFinite(round.score) ? { round, index, score: round.score } : null).filter(Boolean)
  if (!scores.length) {
    return <div className="progress-empty-trend"><span aria-hidden="true">↗</span><p>Пройди первый раунд, чтобы здесь появилась динамика результатов.</p></div>
  }
  if (scores.length === 1) {
    return <div className="progress-single-trend"><span className="progress-single-dot" aria-hidden="true" /><div><strong>{scores[0].score} / 100</strong><span>Раунд {scores[0].index + 1} · пока одна точка для сравнения</span></div></div>
  }

  const width = 640
  const height = 220
  const padX = 30
  const padY = 24
  const points = scores.map(({ index, score }) => ({
    x: padX + (index / Math.max(1, rounds.length - 1)) * (width - padX * 2),
    y: height - padY - (Math.max(0, Math.min(100, score)) / 100) * (height - padY * 2),
    score,
    round: index + 1,
  }))
  const adjacentLines = points.slice(1).flatMap((point, index) => points[index].round + 1 === point.round ? [{ from: points[index], to: point }] : [])

  return <div className="progress-chart-wrap">
    <svg className="progress-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-labelledby="progress-chart-title progress-chart-desc" preserveAspectRatio="none">
      <title id="progress-chart-title">Динамика результатов обычных раундов</title>
      <desc id="progress-chart-desc">{scores.map((item) => `Раунд ${item.index + 1}: ${item.score} из 100`).join('. ')}</desc>
      {[0, 50, 100].map((tick) => {
        const y = height - padY - (tick / 100) * (height - padY * 2)
        return <g key={tick}><line x1={padX} y1={y} x2={width - padX} y2={y} className="progress-chart-grid" /><text x="0" y={y + 4} className="progress-chart-tick">{tick}</text></g>
      })}
      {adjacentLines.map(({ from, to }) => <line key={`${from.round}-${to.round}`} x1={from.x} y1={from.y} x2={to.x} y2={to.y} className="progress-chart-line" />)}
      {points.map((point) => <g key={point.round}>
        <circle cx={point.x} cy={point.y} r="6" className="progress-chart-point" />
        <text x={point.x} y={height - 2} textAnchor="middle" className="progress-chart-round-label">{point.round}</text>
        <title>{`Раунд ${point.round}: ${point.score} из 100`}</title>
      </g>)}
    </svg>
    <div className="progress-chart-caption"><span>Раунд по порядку</span><span>Баллы из 100</span></div>
  </div>
}

export function ProgressScreen({ profile, onLogout, data, mistakeCount, onBack, onOpenMistakes }) {
  const rounds = data.completedRounds
  return <main className="shell progress-shell">
    <header className="topbar topbar-home progress-topbar">
      <span className="brand-mark"><img src={fraudMark} alt="" aria-hidden="true" /></span>
      <div className="brand-copy"><p className="eyebrow">ТВОЯ ИСТОРИЯ ОБУЧЕНИЯ</p><h1>Не попадись</h1></div>
      <div className="profile-actions"><span className="profile-name" title={profile.name}>{profile.name}</span><Button type="button" variant="secondary" className="profile-switch" onClick={onLogout}>Сменить профиль</Button></div>
    </header>
    <div className="progress-heading">
      <Button type="button" variant="ghost" className="progress-back" onClick={onBack}>← На главную</Button>
      <p className="eyebrow">ЛИЧНЫЙ ПРОГРЕСС</p>
      <h2>Мой прогресс</h2>
      <p>Смотри, как меняется твоя внимательность от раунда к раунду.</p>
    </div>

    <section className="progress-overview" aria-label="Основные показатели">
      <div className="progress-best"><span className="eyebrow">ЛУЧШИЙ РЕЗУЛЬТАТ</span><strong>{data.bestScore ?? '—'}<small>{data.bestScore === null ? '' : ' / 100'}</small></strong><span className="progress-best-note">{data.roundCount ? 'среди завершенных раундов' : 'появится после первого раунда'}</span></div>
      <div className="progress-side-metrics">
        <div className="progress-metric progress-metric-rounds"><strong>{data.roundCount}</strong><span>раундов завершено</span></div>
        <div className="progress-metric progress-metric-average"><strong>{data.averageScore === null ? '—' : `${data.averageScore}`}{data.averageScore !== null && <small> / 100</small>}</strong><span>средний результат</span></div>
        <div className="progress-learned"><span>Изучено в архиве</span><strong>{data.learnedCount} <small>из 20</small></strong></div>
      </div>
    </section>

    <section className="progress-section progress-trend-section" aria-labelledby="progress-trend-title">
      <div className="progress-section-heading"><div><p className="eyebrow">ПОСЛЕДОВАТЕЛЬНОСТЬ РАУНДОВ</p><h3 id="progress-trend-title">Динамика результата</h3></div><span className="progress-section-index">01</span></div>
      <ScoreTrend rounds={rounds} />
    </section>

    <section className="progress-analysis" aria-label="Анализ ошибок">
      <div className="progress-category-analysis">
        <div className="progress-section-heading"><div><p className="eyebrow">ПО ТЕМАМ</p><h3>Где ошибался</h3></div><span className="progress-section-index">02</span></div>
        <ul className="progress-rate-list">{CATEGORY_ORDER.map((category) => {
          const item = data.categories.find((entry) => entry.name === category)
          return <li key={category} className="progress-rate-row">
            <span className="progress-rate-name">{category}</span>
            {item?.attempts ? <><span className="progress-rate-track" aria-hidden="true"><span style={{ width: `${Math.round(item.ratio * 100)}%` }} /></span><strong>{formatRate(item)}</strong></> : <strong className="progress-no-data">Нет данных</strong>}
          </li>
        })}</ul>
        <p className="progress-method-note">Доля неверных действий среди проверенных ситуаций темы.</p>
      </div>

      <div className="progress-trigger-analysis">
        <div className="progress-section-heading"><div><p className="eyebrow">ПСИХОЛОГИЧЕСКИЕ ПРИЕМЫ</p><h3>Что стоит замечать</h3></div><span className="progress-section-index">03</span></div>
        {data.triggers.length ? <ul className="progress-trigger-list">{data.triggers.map((item) => <li key={item.name}><span>{item.name}</span><strong>{formatRate(item)}</strong></li>)}</ul> : <p className="progress-limited-note">{data.triggerErrorCount === 0 ? 'Повторяющихся ошибок по психологическим приемам пока не видно.' : `Есть отдельные ошибки, но их пока недостаточно, чтобы выделить прием как слабое место. Наблюдений: ${data.triggerObservations}.`}</p>}
      </div>
    </section>

    <section className="progress-section progress-history-section" aria-labelledby="progress-history-title">
      <div className="progress-section-heading"><div><p className="eyebrow">ЗАВЕРШЕННЫЕ ОБЫЧНЫЕ РАУНДЫ</p><h3 id="progress-history-title">История</h3></div><span className="progress-section-index">04</span></div>
      {rounds.length ? <ol className="progress-history-list">{[...rounds].reverse().map((round, reversedIndex) => {
        const originalIndex = rounds.length - reversedIndex
        const checkedItems = (round.items ?? []).filter((item) => item.checked && item.result)
        const correct = checkedItems.filter((item) => item.result.actionCorrect === true).length
        const score = Number.isFinite(round.score) ? `${round.score} / 100` : 'Результат не сохранен'
        return <li key={round.id ?? `${round.completedAt ?? 'undated'}-${originalIndex}`}>
          <span className="progress-history-number">{String(originalIndex).padStart(2, '0')}</span>
          <div className="progress-history-main"><strong>Раунд {originalIndex}</strong><span>{formatCompletedAt(round.completedAt)}</span></div>
          <span className="progress-history-correct">{checkedItems.length === 5 ? `${correct} из 5 верных` : checkedItems.length ? `${correct} верных · данные неполные` : 'Нет данных об ответах'}</span>
          <strong className="progress-history-score">{score}</strong>
        </li>
      })}</ol> : <div className="progress-history-empty">История появится после завершения первого обычного раунда.</div>}
    </section>

    {mistakeCount > 0 && <button type="button" className="progress-mistakes-link" onClick={onOpenMistakes}>
      <span><small>МОЖНО ПОТРЕНИРОВАТЬСЯ</small><strong>{mistakeCount} ситуац{mistakeCount === 1 ? 'ия' : 'ии'} ждут повторения</strong></span><span aria-hidden="true">↗</span>
    </button>}
  </main>
}
