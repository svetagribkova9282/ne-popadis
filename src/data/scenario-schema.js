export const SCENARIO_FORMATS = ['call', 'messenger', 'sms', 'listing', 'physical', 'mixed']
export const SCENARIO_CATEGORIES = [
  'Банк и официальные лица',
  'Посылки, покупки, QR',
  'Работа и деньги',
  'Свои люди',
  'Поездки и жилье',
]

const LEGACY_CHANNEL_FORMATS = {
  'звонок': 'call',
  'мессенджер': 'messenger',
  'sms': 'sms',
  'СМС': 'sms',
  'объявление': 'listing',
  'объявление и мессенджер': 'messenger',
}

export function getScenarioFormat(scenario) {
  if (!scenario || typeof scenario !== 'object') return 'legacy'
  if (scenario.schemaVersion === 2 && scenario.format) return scenario.format
  return LEGACY_CHANNEL_FORMATS[scenario.channel] ?? 'legacy'
}

export function normalizeScenario(scenario) {
  if (!scenario || typeof scenario !== 'object') return scenario
  if (scenario.schemaVersion === 2) return scenario
  return { ...scenario, schemaVersion: 1, format: getScenarioFormat(scenario) }
}

export function validateScenario(scenario) {
  const errors = []
  if (!scenario || typeof scenario !== 'object') return ['Запись сценария должна быть объектом.']
  const v2 = scenario.schemaVersion === 2
  if (v2 && !SCENARIO_FORMATS.includes(scenario.format)) errors.push('Неизвестный format.')
  if (!scenario.id || !scenario.category || !scenario.title) errors.push('Не заполнены ID, категория или заголовок.')
  if (scenario.triggerExplanation !== undefined && (typeof scenario.triggerExplanation !== 'string' || scenario.triggerExplanation.trim() === '')) errors.push('triggerExplanation должен быть непустой строкой, если указан.')
  if (!Array.isArray(scenario.messages) || scenario.messages.length === 0) errors.push('Нужен хотя бы один блок messages.')
  const segmentIds = new Set()
  for (const message of scenario.messages ?? []) {
    if (v2 && !message.id) errors.push('У сообщения v2 отсутствует id.')
    for (const segment of message.segments ?? []) {
      if (!segment.id || segmentIds.has(segment.id)) errors.push(`Пустой или повторный ID сегмента: ${segment.id || '(пусто)'}.`)
      segmentIds.add(segment.id)
      if (typeof segment.text !== 'string' || typeof segment.isRedFlag !== 'boolean' || !segment.explanation) errors.push(`Неполный сегмент ${segment.id}.`)
    }
    for (const visual of message.visuals ?? []) {
      if (!visual.id || segmentIds.has(visual.id)) errors.push(`Пустой или повторный ID визуального признака: ${visual.id || '(пусто)'}.`)
      segmentIds.add(visual.id)
      if (!visual.label || typeof visual.isRedFlag !== 'boolean' || !visual.explanation) errors.push(`Неполный визуальный признак ${visual.id}.`)
    }
  }
  if (!Array.isArray(scenario.options) || scenario.options.length < 3 || scenario.options.length > 4) errors.push('Нужно 3–4 варианта действий.')
  if ((scenario.options ?? []).filter((option) => option.correct === true).length !== 1) errors.push('Должен быть ровно один правильный вариант.')
  if (v2) {
    const messageIds = new Set((scenario.messages ?? []).map((message) => message.id))
    const revealMode = scenario.presentation?.revealMode
    const stages = scenario.presentation?.stages
    if (!['all', 'stepwise'].includes(revealMode)) errors.push('presentation.revealMode должен быть all или stepwise.')
    if (revealMode === 'stepwise' && (!Array.isArray(stages) || stages.length === 0)) errors.push('Для stepwise нужны этапы presentation.stages.')
    if (revealMode === 'all' && stages !== undefined) errors.push('Для revealMode all поле stages не требуется.')
    for (const stage of stages ?? []) {
      if (!Array.isArray(stage.messageIds) || stage.messageIds.length === 0 || stage.messageIds.some((id) => !messageIds.has(id))) errors.push(`Этап ${stage.id} ссылается на неизвестное сообщение.`)
    }
    if (!Array.isArray(scenario.sourceCoverage) || scenario.sourceCoverage.length === 0) errors.push('Для v2 не описано, какие тезисы подтверждает источник.')
  }
  if (scenario.library) {
    if (!scenario.library.summary || !scenario.library.howItWorks || !scenario.library.consequences) errors.push('Не заполнены справочные поля library.')
    if (!Array.isArray(scenario.library.warningSegmentIds) || scenario.library.warningSegmentIds.length === 0) errors.push('Для библиотеки нужен хотя бы один связанный признак опасности.')
    const libraryTargets = new Map((scenario.messages ?? []).flatMap((message) => [
      ...(message.segments ?? []),
      ...(message.visuals ?? []),
    ]).map((item) => [item.id, item]))
    for (const id of scenario.library.warningSegmentIds ?? []) {
      const target = libraryTargets.get(id)
      if (!target) errors.push(`Библиотека ссылается на неизвестный сегмент ${id}.`)
      else if (target.isRedFlag !== true) errors.push(`Библиотека ссылается на нейтральный фрагмент ${id}.`)
    }
  }
  if (scenario.sourceVerified === true) {
    try {
      const url = new URL(scenario.sourceUrl)
      if (!['http:', 'https:'].includes(url.protocol) || !scenario.sourceTitle || !scenario.sourceCheckedAt) errors.push('Неполные данные проверенного источника.')
    } catch {
      errors.push('URL проверенного источника некорректен.')
    }
  }
  return errors
}

export function validateScenarioBank(scenarios) {
  const ids = new Set()
  const errors = []
  for (const raw of scenarios) {
    const scenario = normalizeScenario(raw)
    if (ids.has(scenario?.id)) errors.push(`Повтор ID сценария: ${scenario?.id}.`)
    ids.add(scenario?.id)
    errors.push(...validateScenario(scenario).map((error) => `${scenario?.id}: ${error}`))
  }
  if (scenarios.length !== 20) errors.push(`В полном банке должно быть ровно 20 сценариев, найдено ${scenarios.length}.`)
  for (const category of SCENARIO_CATEGORIES) {
    const count = scenarios.filter((item) => item?.category === category && isScenarioReady(normalizeScenario(item))).length
    if (count !== 4) errors.push(`В категории «${category}» должно быть 4 готовых сценария, найдено ${count}.`)
  }
  return errors
}

export function isScenarioReady(scenario) {
  return scenario?.sourceVerified === true
    && Boolean(scenario.sourceUrl)
    && Boolean(scenario.sourceCheckedAt)
    && validateScenario(scenario).length === 0
}
