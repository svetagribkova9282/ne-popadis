import { SCENARIO_CATEGORIES, SCENARIO_FORMATS } from './scenario-schema.js'
import { calculateResult } from '../game/game.js'

const EXPECTED_SCENARIO_COUNT = 20
const EXPECTED_PER_CATEGORY = 4
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0
}

function isDateOrNull(value) {
  if (value === null) return true
  if (!isNonEmptyString(value) || !DATE_PATTERN.test(value)) return false
  const parsed = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value
}

function isHttpUrl(value) {
  if (!isNonEmptyString(value)) return false
  try {
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) && Boolean(url.hostname)
  } catch {
    return false
  }
}

function add(errors, scenarioId, field, message) {
  errors.push({ scenarioId: scenarioId || '(неизвестный сценарий)', field, message })
}

function validateSource(source, errors, scenarioId, fieldPrefix, { publishedDateRequired = false } = {}) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    add(errors, scenarioId, fieldPrefix, 'должен быть объектом источника.')
    return
  }
  if (!isNonEmptyString(source.title)) add(errors, scenarioId, `${fieldPrefix}.title`, 'укажите непустое название источника.')
  if (!isHttpUrl(source.url)) add(errors, scenarioId, `${fieldPrefix}.url`, 'ожидается абсолютная ссылка HTTP или HTTPS.')
  if (publishedDateRequired && !isDateOrNull(source.publishedAt)) {
    add(errors, scenarioId, `${fieldPrefix}.publishedAt`, 'ожидается дата YYYY-MM-DD или null.')
  } else if (source.publishedAt !== undefined && !isDateOrNull(source.publishedAt)) {
    add(errors, scenarioId, `${fieldPrefix}.publishedAt`, 'ожидается дата YYYY-MM-DD или null.')
  }
  for (const dateField of ['updatedAt', 'checkedAt']) {
    if (source[dateField] !== undefined && !isDateOrNull(source[dateField])) {
      add(errors, scenarioId, `${fieldPrefix}.${dateField}`, 'ожидается дата YYYY-MM-DD или null.')
    }
  }
}

function validateScenario(scenario, errors, seenScenarioIds) {
  const scenarioId = isNonEmptyString(scenario?.id) ? scenario.id : '(без ID)'
  if (!scenario || typeof scenario !== 'object' || Array.isArray(scenario)) {
    add(errors, scenarioId, '(запись)', 'сценарий должен быть объектом.')
    return
  }

  if (!isNonEmptyString(scenario.id)) add(errors, scenarioId, 'id', 'обязателен непустой ID.')
  else if (seenScenarioIds.has(scenario.id)) add(errors, scenarioId, 'id', 'ID сценария повторяется в банке.')
  else seenScenarioIds.add(scenario.id)

  if (!SCENARIO_CATEGORIES.includes(scenario.category)) add(errors, scenarioId, 'category', 'значение не входит в пять категорий приложения.')
  for (const field of ['title', 'channel', 'trigger', 'rightAction']) {
    if (!isNonEmptyString(scenario[field])) add(errors, scenarioId, field, 'обязательное поле должно быть непустой строкой.')
  }

  const version = scenario.schemaVersion ?? 1
  if (![1, 2].includes(version)) add(errors, scenarioId, 'schemaVersion', 'поддерживаются версии 1 и 2.')
  if (version === 2 && !SCENARIO_FORMATS.includes(scenario.format)) add(errors, scenarioId, 'format', 'неизвестный формат коммуникации.')
  if (scenario.triggerExplanation !== undefined && !isNonEmptyString(scenario.triggerExplanation)) {
    add(errors, scenarioId, 'triggerExplanation', 'если поле задано, оно должно быть непустой строкой.')
  }

  const messages = scenario.messages
  if (!Array.isArray(messages) || messages.length === 0) {
    add(errors, scenarioId, 'messages', 'нужен непустой массив сообщений.')
  }
  const messageIds = new Set()
  const interactiveIds = new Set()
  const redFlagIds = new Set()
  const allInteractiveIds = []

  for (const [messageIndex, message] of (Array.isArray(messages) ? messages : []).entries()) {
    const field = `messages[${messageIndex}]`
    if (!message || typeof message !== 'object' || Array.isArray(message)) {
      add(errors, scenarioId, field, 'сообщение должно быть объектом.')
      continue
    }
    if (version === 2) {
      if (!isNonEmptyString(message.id)) add(errors, scenarioId, `${field}.id`, 'для схемы v2 нужен непустой ID сообщения.')
      else if (messageIds.has(message.id)) add(errors, scenarioId, `${field}.id`, 'ID сообщения повторяется внутри сценария.')
      else messageIds.add(message.id)
      if (!isNonEmptyString(message.kind)) add(errors, scenarioId, `${field}.kind`, 'для схемы v2 нужен тип сообщения.')
    }
    if (!isNonEmptyString(message.speaker)) add(errors, scenarioId, `${field}.speaker`, 'нужно непустое имя отправителя или говорящего.')
    if (message.side !== undefined && !['incoming', 'outgoing'].includes(message.side)) {
      add(errors, scenarioId, `${field}.side`, 'допустимы значения incoming и outgoing.')
    }

    const segments = message.segments === undefined ? [] : message.segments
    const visuals = message.visuals === undefined ? [] : message.visuals
    if (!Array.isArray(segments)) add(errors, scenarioId, `${field}.segments`, 'если поле задано, оно должно быть массивом.')
    if (!Array.isArray(visuals)) add(errors, scenarioId, `${field}.visuals`, 'если поле задано, оно должно быть массивом.')
    const renderable = []

    for (const [segmentIndex, segment] of (Array.isArray(segments) ? segments : []).entries()) {
      const segmentField = `${field}.segments[${segmentIndex}]`
      if (!segment || typeof segment !== 'object' || Array.isArray(segment)) {
        add(errors, scenarioId, segmentField, 'фрагмент должен быть объектом.')
        continue
      }
      if (!isNonEmptyString(segment.id)) add(errors, scenarioId, `${segmentField}.id`, 'нужен непустой ID фрагмента.')
      else if (interactiveIds.has(segment.id)) add(errors, scenarioId, `${segmentField}.id`, 'ID интерактивного фрагмента повторяется внутри сценария.')
      else {
        interactiveIds.add(segment.id)
        allInteractiveIds.push(segment.id)
      }
      if (!isNonEmptyString(segment.text)) add(errors, scenarioId, `${segmentField}.text`, 'текстовый сегмент не должен быть пустым.')
      else renderable.push(segment.text)
      if (typeof segment.isRedFlag !== 'boolean') add(errors, scenarioId, `${segmentField}.isRedFlag`, 'ожидается логическое значение.')
      else if (segment.isRedFlag && isNonEmptyString(segment.id)) redFlagIds.add(segment.id)
      if (!isNonEmptyString(segment.explanation)) add(errors, scenarioId, `${segmentField}.explanation`, 'нужно непустое пояснение сегмента.')
    }

    for (const [visualIndex, visual] of (Array.isArray(visuals) ? visuals : []).entries()) {
      const visualField = `${field}.visuals[${visualIndex}]`
      if (!visual || typeof visual !== 'object' || Array.isArray(visual)) {
        add(errors, scenarioId, visualField, 'визуальный признак должен быть объектом.')
        continue
      }
      if (!isNonEmptyString(visual.id)) add(errors, scenarioId, `${visualField}.id`, 'нужен непустой ID визуального признака.')
      else if (interactiveIds.has(visual.id)) add(errors, scenarioId, `${visualField}.id`, 'ID интерактивного фрагмента повторяется внутри сценария.')
      else {
        interactiveIds.add(visual.id)
        allInteractiveIds.push(visual.id)
      }
      if (!isNonEmptyString(visual.label)) add(errors, scenarioId, `${visualField}.label`, 'нужна непустая подпись для отображения.')
      else renderable.push(visual.label)
      if (visual.type !== undefined && !isNonEmptyString(visual.type)) add(errors, scenarioId, `${visualField}.type`, 'если поле задано, оно должно быть непустой строкой.')
      if (typeof visual.isRedFlag !== 'boolean') add(errors, scenarioId, `${visualField}.isRedFlag`, 'ожидается логическое значение.')
      else if (visual.isRedFlag && isNonEmptyString(visual.id)) redFlagIds.add(visual.id)
      if (!isNonEmptyString(visual.explanation)) add(errors, scenarioId, `${visualField}.explanation`, 'нужно непустое пояснение визуального признака.')
    }
    if (renderable.length === 0) add(errors, scenarioId, field, 'сообщение должно содержать отображаемый текст или визуальный признак.')
  }

  const options = scenario.options
  if (!Array.isArray(options) || options.length < 3 || options.length > 4) {
    add(errors, scenarioId, 'options', 'нужно от 3 до 4 вариантов действия.')
  }
  const optionIds = new Set()
  let correctCount = 0
  for (const [optionIndex, option] of (Array.isArray(options) ? options : []).entries()) {
    const field = `options[${optionIndex}]`
    if (!option || typeof option !== 'object' || Array.isArray(option)) {
      add(errors, scenarioId, field, 'вариант действия должен быть объектом.')
      continue
    }
    if (!isNonEmptyString(option.id)) add(errors, scenarioId, `${field}.id`, 'нужен непустой ID варианта.')
    else if (optionIds.has(option.id)) add(errors, scenarioId, `${field}.id`, 'ID варианта действия повторяется.')
    else optionIds.add(option.id)
    if (!isNonEmptyString(option.text)) add(errors, scenarioId, `${field}.text`, 'нужен непустой текст варианта.')
    if (!isNonEmptyString(option.explanation)) add(errors, scenarioId, `${field}.explanation`, 'нужно непустое пояснение варианта.')
    if (typeof option.correct !== 'boolean') add(errors, scenarioId, `${field}.correct`, 'ожидается логическое значение.')
    else if (option.correct) correctCount += 1
  }
  if (correctCount !== 1) add(errors, scenarioId, 'options.correct', `должен быть ровно один правильный вариант, найдено ${correctCount}.`)

  if (redFlagIds.size === 0) add(errors, scenarioId, 'messages.*.isRedFlag', 'нужен хотя бы один подозрительный фрагмент для игрового разбора.')

  if (!scenario.library || typeof scenario.library !== 'object' || Array.isArray(scenario.library)) {
    add(errors, scenarioId, 'library', 'нужен объект разбора для архива сценариев.')
  } else {
    for (const field of ['summary', 'howItWorks', 'consequences', 'safeAction', 'sourceRef']) {
      if (!isNonEmptyString(scenario.library[field])) add(errors, scenarioId, `library.${field}`, 'нужно непустое значение.')
    }
    if (scenario.library.safeAction !== 'rightAction') add(errors, scenarioId, 'library.safeAction', 'в текущем формате ссылка на безопасное действие должна быть "rightAction".')
    const warningIds = scenario.library.warningSegmentIds
    if (!Array.isArray(warningIds) || warningIds.length === 0) {
      add(errors, scenarioId, 'library.warningSegmentIds', 'нужна непустая связь с опасными фрагментами.')
    } else {
      const seenWarningIds = new Set()
      for (const [index, id] of warningIds.entries()) {
        if (!isNonEmptyString(id)) add(errors, scenarioId, `library.warningSegmentIds[${index}]`, 'ID должен быть непустой строкой.')
        else if (seenWarningIds.has(id)) add(errors, scenarioId, `library.warningSegmentIds[${index}]`, 'ID фрагмента повторяется в списке.')
        else if (!redFlagIds.has(id)) add(errors, scenarioId, `library.warningSegmentIds[${index}]`, 'ID должен ссылаться на существующий подозрительный фрагмент.')
        seenWarningIds.add(id)
      }
    }
    if (scenario.library.sourceRef !== 'primary') add(errors, scenarioId, 'library.sourceRef', 'в текущих сценариях источник разбора должен ссылаться на primary.')
  }

  if (scenario.sourceVerified !== true) add(errors, scenarioId, 'sourceVerified', 'для активного банка источник должен быть отмечен проверенным в данных.')
  if (!isNonEmptyString(scenario.sourceTitle)) add(errors, scenarioId, 'sourceTitle', 'нужно название основного источника.')
  if (!isHttpUrl(scenario.sourceUrl)) add(errors, scenarioId, 'sourceUrl', 'ожидается абсолютная ссылка HTTP или HTTPS.')
  if (!isDateOrNull(scenario.sourcePublishedAt)) add(errors, scenarioId, 'sourcePublishedAt', 'ожидается дата YYYY-MM-DD или null.')
  if (scenario.sourceUpdatedAt !== undefined && !isDateOrNull(scenario.sourceUpdatedAt)) add(errors, scenarioId, 'sourceUpdatedAt', 'ожидается дата YYYY-MM-DD или null.')
  if (!isDateOrNull(scenario.sourceCheckedAt) || !scenario.sourceCheckedAt) add(errors, scenarioId, 'sourceCheckedAt', 'нужна дата проверки в формате YYYY-MM-DD.')
  if (scenario.supportingSources !== undefined) {
    if (!Array.isArray(scenario.supportingSources)) add(errors, scenarioId, 'supportingSources', 'если поле задано, оно должно быть массивом.')
    else scenario.supportingSources.forEach((source, index) => validateSource(source, errors, scenarioId, `supportingSources[${index}]`))
  }

  if (version === 2) {
    if (!Array.isArray(scenario.sourceCoverage) || scenario.sourceCoverage.length === 0 || scenario.sourceCoverage.some((item) => !isNonEmptyString(item))) {
      add(errors, scenarioId, 'sourceCoverage', 'нужен непустой список тезисов, связанных с источником.')
    }
    const presentation = scenario.presentation
    if (!presentation || typeof presentation !== 'object' || !['all', 'stepwise'].includes(presentation.revealMode)) {
      add(errors, scenarioId, 'presentation.revealMode', 'ожидается all или stepwise.')
    } else if (presentation.revealMode === 'stepwise') {
      if (!Array.isArray(presentation.stages) || presentation.stages.length === 0) {
        add(errors, scenarioId, 'presentation.stages', 'для stepwise нужен непустой список этапов.')
      } else {
        const stageIds = new Set()
        const referencedMessageIds = new Set()
        for (const [stageIndex, stage] of presentation.stages.entries()) {
          const field = `presentation.stages[${stageIndex}]`
          if (!stage || typeof stage !== 'object' || Array.isArray(stage)) {
            add(errors, scenarioId, field, 'этап должен быть объектом.')
            continue
          }
          if (!isNonEmptyString(stage.id)) add(errors, scenarioId, `${field}.id`, 'нужен непустой ID этапа.')
          else if (stageIds.has(stage.id)) add(errors, scenarioId, `${field}.id`, 'ID этапа повторяется.')
          else stageIds.add(stage.id)
          if (!Array.isArray(stage.messageIds) || stage.messageIds.length === 0) {
            add(errors, scenarioId, `${field}.messageIds`, 'нужен непустой список ID сообщений.')
            continue
          }
          for (const [messageIndex, messageId] of stage.messageIds.entries()) {
            if (!messageIds.has(messageId)) add(errors, scenarioId, `${field}.messageIds[${messageIndex}]`, `нет сообщения с ID "${messageId}".`)
            else if (referencedMessageIds.has(messageId)) add(errors, scenarioId, `${field}.messageIds[${messageIndex}]`, `сообщение "${messageId}" уже назначено другому этапу.`)
            referencedMessageIds.add(messageId)
          }
        }
        for (const messageId of messageIds) {
          if (!referencedMessageIds.has(messageId)) add(errors, scenarioId, 'presentation.stages', `сообщение "${messageId}" не включено ни в один этап.`)
        }
      }
    }
  }

  if (options && Array.isArray(options) && options.length && correctCount === 1 && optionIds.size === options.length && Array.isArray(messages)) {
    try {
      const correctOption = options.find((option) => option?.correct === true)
      const simulated = calculateResult(scenario, { answerId: correctOption.id, selectedSegmentIds: allInteractiveIds })
      if (simulated.points !== 20 || simulated.actionCorrect !== true || !Array.isArray(simulated.found) || !Array.isArray(simulated.missed) || !Array.isArray(simulated.incorrect)) {
        add(errors, scenarioId, 'gameplay', 'сценарий не выдаёт ожидаемую структуру результата из calculateResult.')
      }
    } catch (error) {
      add(errors, scenarioId, 'gameplay', `игровая проверка завершилась ошибкой: ${error.message}`)
    }
  }
}

export function validateScenarioBank(scenarios) {
  const errors = []
  if (!Array.isArray(scenarios)) {
    add(errors, '(банк)', '(root)', 'ожидается JSON-массив сценариев.')
    return errors
  }

  if (scenarios.length !== EXPECTED_SCENARIO_COUNT) {
    add(errors, '(банк)', '(count)', `должно быть ровно ${EXPECTED_SCENARIO_COUNT} сценариев, найдено ${scenarios.length}.`)
  }

  const ids = new Set()
  scenarios.forEach((scenario) => validateScenario(scenario, errors, ids))
  for (const category of SCENARIO_CATEGORIES) {
    const count = scenarios.filter((scenario) => scenario?.category === category).length
    if (count !== EXPECTED_PER_CATEGORY) {
      add(errors, '(банк)', `categories.${category}`, `ожидается ${EXPECTED_PER_CATEGORY} сценария, найдено ${count}.`)
    }
  }
  return errors
}
