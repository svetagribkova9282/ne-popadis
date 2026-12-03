export function getLearnedScenarioIds(state) {
  const outcomes = state.completedRounds.flatMap((round) => round.items ?? [])
  if (state.activeSession) {
    outcomes.push(...(state.activeSession.items ?? []).filter((item) => item.checked))
  }
  return new Set(outcomes
    .filter((item) => item.checked && item.result && item.scenarioId)
    .map((item) => item.scenarioId))
}

export function getLibraryWarningItems(scenario) {
  const itemsById = new Map((scenario.messages ?? []).flatMap((message) => [
    ...(message.segments ?? []).map((item) => ({ ...item, type: 'text' })),
    ...(message.visuals ?? []).map((item) => ({ ...item, type: 'visual' })),
  ]).map((item) => [item.id, item]))

  return (scenario.library?.warningSegmentIds ?? [])
    .map((id) => itemsById.get(id))
    .filter(Boolean)
}
