import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

export const FRAUD_NEWS_SOURCES = ['ТАСС', 'Банк России', 'МВД Медиа']
const REVIEW_STATUSES = new Set(['needs_review', 'accepted', 'rejected', 'covered'])

export function validateCandidateCatalog(value, label = 'каталог') {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.schemaVersion !== 1 || !Array.isArray(value.candidates)) {
    throw new Error(`${label}: ожидается объект каталога schemaVersion 1 с массивом candidates.`)
  }

  const ids = new Set()
  for (const [index, candidate] of value.candidates.entries()) {
    const name = `${label}, запись ${index + 1}`
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) throw new Error(`${name}: ожидается объект кандидата.`)
    if (typeof candidate.id !== 'string' || !candidate.id.trim()) throw new Error(`${name}: отсутствует стабильный id.`)
    if (ids.has(candidate.id)) throw new Error(`${name}: повторяется id ${candidate.id}.`)
    ids.add(candidate.id)
    if (!REVIEW_STATUSES.has(candidate.status)) throw new Error(`${name}: недопустимый статус ручной проверки.`)
    for (const field of ['source', 'title', 'publishedAt', 'url']) {
      if (typeof candidate[field] !== 'string' || !candidate[field].trim()) throw new Error(`${name}: поле ${field} должно быть непустой строкой.`)
    }
  }
  return value
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalize(value[key])]))
  }
  return value
}

function comparableCatalog(catalog) {
  return canonicalize({
    ...catalog,
    candidates: [...catalog.candidates].sort((a, b) => a.id.localeCompare(b.id)),
  })
}

export function hasSameCandidateCatalog(left, right) {
  validateCandidateCatalog(left, 'левый каталог')
  validateCandidateCatalog(right, 'правый каталог')
  return JSON.stringify(comparableCatalog(left)) === JSON.stringify(comparableCatalog(right))
}

function markdownSafe(value) {
  return String(value).replace(/[\\`*_{}\[\]()#+.!|<>]/gu, '\\$&').replace(/\s+/gu, ' ').trim()
}

function validateDiagnostics(diagnostics) {
  if (!diagnostics || typeof diagnostics !== 'object' || !diagnostics.sources || typeof diagnostics.sources !== 'object') {
    throw new Error('Диагностика сборщика не содержит объект sources.')
  }
  for (const source of FRAUD_NEWS_SOURCES) {
    const item = diagnostics.sources[source]
    if (!item || typeof item.ok !== 'boolean' || !Number.isInteger(item.found) || item.found < 0) {
      throw new Error(`Диагностика источника «${source}» отсутствует или имеет неверную структуру.`)
    }
    if (!item.ok && typeof item.error !== 'string') throw new Error(`Для недоступного источника «${source}» отсутствует описание ошибки.`)
  }
  return diagnostics
}

export function decideFraudNewsUpdate({ mainCatalog, candidateCatalog, pendingCatalog = null, diagnostics }) {
  validateCandidateCatalog(mainCatalog, 'каталог main')
  validateCandidateCatalog(candidateCatalog, 'каталог-кандидат')
  if (pendingCatalog) validateCandidateCatalog(pendingCatalog, 'каталог открытого PR')
  validateDiagnostics(diagnostics)

  const successfulSources = FRAUD_NEWS_SOURCES.filter((source) => diagnostics.sources[source].ok)
  const failedSources = FRAUD_NEWS_SOURCES.filter((source) => !diagnostics.sources[source].ok)
  const sourceCounts = Object.fromEntries(FRAUD_NEWS_SOURCES.map((source) => [source, diagnostics.sources[source].found]))

  if (successfulSources.length === 0) {
    return {
      action: 'none',
      reason: 'Все три источника недоступны; каталог и PR оставлены без изменений.',
      newCandidates: 0,
      changedRecords: 0,
      duplicates: diagnostics.duplicates ?? 0,
      skipped: diagnostics.skipped ?? 0,
      successfulSources,
      failedSources,
      sourceCounts,
    }
  }

  const reference = pendingCatalog ?? mainCatalog
  const candidateIds = new Set(candidateCatalog.candidates.map((candidate) => candidate.id))
  const missingIds = reference.candidates.filter((candidate) => !candidateIds.has(candidate.id)).map((candidate) => candidate.id)
  if (missingIds.length) {
    throw new Error(`Кандидатный каталог пытается удалить сохранённые записи (${missingIds.slice(0, 5).join(', ')}); автоматическое удаление запрещено.`)
  }
  if (hasSameCandidateCatalog(reference, candidateCatalog)) {
    return {
      action: 'none',
      reason: pendingCatalog
        ? 'Содержимое совпадает с открытым PR; новый коммит и изменение PR не нужны.'
        : 'Каталог не изменился относительно main; PR и коммит не нужны.',
      newCandidates: 0,
      changedRecords: 0,
      duplicates: diagnostics.duplicates ?? 0,
      skipped: diagnostics.skipped ?? 0,
      successfulSources,
      failedSources,
      sourceCounts,
    }
  }

  const referenceById = new Map(reference.candidates.map((candidate) => [candidate.id, candidate]))
  const newCandidates = candidateCatalog.candidates.filter((candidate) => !referenceById.has(candidate.id))
  const changedRecords = candidateCatalog.candidates.filter((candidate) => {
    const previous = referenceById.get(candidate.id)
    return !previous || JSON.stringify(canonicalize(previous)) !== JSON.stringify(canonicalize(candidate))
  })
  const action = pendingCatalog ? 'update' : 'create'
  const changedTitles = changedRecords.slice(0, 20).map((candidate) =>
    `- ${markdownSafe(candidate.source)} — ${markdownSafe(candidate.title)} (${markdownSafe(candidate.publishedAt)})`,
  )
  const body = [
    'Каталог обновлён автоматическим сборщиком. Все записи предназначены для ручной проверки; игровые сценарии этим workflow не изменяются.',
    '',
    `- Новых кандидатов: ${newCandidates.length}.`,
    `- Записей с изменёнными данными или аналитикой: ${changedRecords.length}.`,
    `- Точных повторов: ${diagnostics.duplicates ?? 0}; пропущено из-за лимита: ${diagnostics.skipped ?? 0}.`,
    `- Успешные источники: ${successfulSources.join(', ') || 'нет'}.`,
    failedSources.length ? `- Временно недоступны: ${failedSources.map((source) => `${source} (${diagnostics.sources[source].error})`).join('; ')}.` : '- Все источники доступны.',
    '',
    'Изменённые записи перечислены ниже; URL и предварительные совпадения со сценариями находятся в JSON каталога.',
    ...changedTitles,
    '',
    'Перед слиянием проверьте первоисточники, категорию и похожие сценарии. Эвристическое совпадение не доказывает новизну или достоверность схемы. Для ручного решения используйте `accepted`, `rejected` или `covered`; новые записи остаются `needs_review`.',
  ].join('\n')

  return {
    action,
    reason: pendingCatalog ? 'В каталоге открытого PR обнаружены содержательные изменения.' : 'Обнаружены содержательные изменения относительно main.',
    newCandidates: newCandidates.length,
    changedRecords: changedRecords.length,
    duplicates: diagnostics.duplicates ?? 0,
    skipped: diagnostics.skipped ?? 0,
    successfulSources,
    failedSources,
    sourceCounts,
    body,
  }
}

async function readJson(filePath, label) {
  let contents
  try {
    contents = await readFile(filePath, 'utf8')
  } catch (error) {
    throw new Error(`${label}: файл недоступен (${error.code ?? error.message}).`)
  }
  try {
    return JSON.parse(contents)
  } catch {
    throw new Error(`${label}: JSON повреждён.`)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mainPath, candidatePath, diagnosticsPath, pendingPath = ''] = process.argv.slice(2)
  if (!mainPath || !candidatePath || !diagnosticsPath) {
    console.error('Использование: node scripts/fraud-news/pr-policy.mjs <main.json> <candidate.json> <diagnostics.json> [pending.json]')
    process.exitCode = 2
  } else {
    Promise.all([
      readJson(mainPath, 'Каталог main'),
      readJson(candidatePath, 'Каталог-кандидат'),
      readJson(diagnosticsPath, 'Диагностика сборщика'),
      pendingPath ? readJson(pendingPath, 'Каталог открытого PR') : Promise.resolve(null),
    ]).then(([mainCatalog, candidateCatalog, diagnostics, pendingCatalog]) => {
      console.log(JSON.stringify(decideFraudNewsUpdate({ mainCatalog, candidateCatalog, pendingCatalog, diagnostics }), null, 2))
    }).catch((error) => {
      console.error(`Не удалось определить действие для PR каталога кандидатов: ${error.message}`)
      process.exitCode = 1
    })
  }
}
