export function classifyAccountScreen({
  authError = '',
  saveError = '',
  home = false,
  activeRound = false,
  summary = false,
  scenario = false,
  review = false,
  needsDisplayName = false,
  authLoading = '',
  authNotice = '',
  authForm = false,
  submitLabel = '',
  unknownScreen = '',
} = {}) {
  if (authError) return { kind: 'error', message: authError, source: 'auth' }
  if (saveError) return { kind: 'error', message: saveError, source: 'save' }

  if (home) return { kind: 'home', detail: activeRound ? 'active-round-available' : 'no-active-round' }
  if (summary) return { kind: 'summary' }
  if (scenario) return { kind: 'scenario' }
  if (review) return { kind: 'review' }
  if (needsDisplayName) return { kind: 'needs-display-name' }
  if (authLoading) return { kind: 'loading', message: authLoading }
  if (authNotice) return { kind: 'notice', message: authNotice }
  if (authForm) return { kind: submitLabel.includes('Подождите') ? 'auth-pending' : 'auth-form', message: submitLabel }

  return { kind: 'unrecognized', detail: unknownScreen || 'no-main-screen' }
}
