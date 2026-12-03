import { getScenarioSources } from '../../data/scenario-sources.js'

export function ScenarioSources({ scenario }) {
  const sources = getScenarioSources(scenario)

  if (sources.length === 0) return null

  return <ul className="source-link-list">
    {sources.map((source) => <li key={source.url}>
      <a href={source.url} target="_blank" rel="noopener noreferrer">{source.title} ↗</a>
    </li>)}
  </ul>
}
