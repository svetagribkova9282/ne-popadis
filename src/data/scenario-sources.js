function normalizeSourceUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null
  try {
    const url = new URL(value)
    if (!['http:', 'https:'].includes(url.protocol)) return null
    return url.href
  } catch {
    return null
  }
}

export function getScenarioSources(scenario) {
  if (!scenario) return []

  const candidates = [
    { title: scenario.sourceTitle, url: scenario.sourceUrl },
    ...(Array.isArray(scenario.supportingSources) ? scenario.supportingSources : []),
  ]
  const seenUrls = new Set()

  return candidates.reduce((sources, source) => {
    const url = normalizeSourceUrl(source?.url)
    if (!url || seenUrls.has(url)) return sources

    seenUrls.add(url)
    let fallbackTitle = ''
    try {
      fallbackTitle = new URL(url).hostname
    } catch {
      // normalizeSourceUrl already validates the address.
    }

    sources.push({
      title: typeof source?.title === 'string' && source.title.trim() ? source.title.trim() : fallbackTitle,
      url,
    })
    return sources
  }, [])
}
