export function createEmptyMistakeTraining() {
  return { activeSession: null, lastActionByScenario: null, lastSessionSummary: null }
}

function collectLatestActionOutcomes(state) {
  const latest = {}
  const rounds = [...(state.completedRounds ?? [])]
  if (state.activeSession) rounds.push(state.activeSession)

  for (const round of rounds) {
    for (const item of round.items ?? []) {
      if (!item?.scenarioId || !item.checked || !item.result) continue
      latest[item.scenarioId] = { actionCorrect: item.result.actionCorrect === true }
    }
  }
  return latest
}

export function normalizeMistakeTrainingState(state) {
  const saved = state.mistakeTraining ?? createEmptyMistakeTraining()
  const lastActionByScenario = saved.lastActionByScenario && typeof saved.lastActionByScenario === 'object'
    ? saved.lastActionByScenario
    : collectLatestActionOutcomes(state)
  const activeSession = saved.activeSession && Array.isArray(saved.activeSession.items)
    ? saved.activeSession
    : null

  return {
    ...state,
    mistakeTraining: {
      ...createEmptyMistakeTraining(),
      ...saved,
      activeSession,
      lastActionByScenario,
    },
  }
}

export function getMistakeQueueIds(state, scenarios) {
  const byId = new Map(scenarios.map((scenario) => [scenario.id, scenario]))
  const latest = normalizeMistakeTrainingState(state).mistakeTraining.lastActionByScenario ?? {}
  return Object.entries(latest)
    .filter(([scenarioId, outcome]) => outcome?.actionCorrect === false && byId.has(scenarioId))
    .map(([scenarioId]) => scenarioId)
}

export function createMistakeSession(state, scenarioIds, scenarios) {
  const scenarioById = new Map(scenarios.map((scenario) => [scenario.id, scenario]))
  const items = [...new Set(scenarioIds)].filter((id) => scenarioById.has(id)).map((scenarioId) => {
    const scenario = scenarioById.get(scenarioId)
    return {
      scenarioId,
      answerId: null,
      selectedSegmentIds: [],
      ...(scenario.schemaVersion === 2 && scenario.presentation?.revealMode === 'stepwise' ? { revealedStageIndex: 0 } : {}),
      checked: false,
      result: null,
    }
  })
  if (!items.length) return null
  return {
    id: crypto.randomUUID(),
    startedAt: new Date().toISOString(),
    index: 0,
    items,
  }
}

export function recordActionOutcome(trainingState, scenarioId, actionCorrect) {
  return {
    ...trainingState,
    lastActionByScenario: {
      ...(trainingState.lastActionByScenario ?? {}),
      [scenarioId]: { actionCorrect: actionCorrect === true },
    },
  }
}
