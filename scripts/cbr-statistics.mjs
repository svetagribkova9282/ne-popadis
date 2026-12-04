import { appendFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

export const STATISTICS_INDEX_URL = 'https://www.cbr.ru/statistics/ib/'
export const SOURCE_TITLE = 'Обзор отчетности об инцидентах информационной безопасности при переводе денежных средств — Банк России'
export const DEFAULT_OUTPUT_PATH = path.resolve('src/data/fraud-statistics.json')

const QUARTERS = ['I', 'II', 'III', 'IV']
const RETRYABLE_NETWORK_CODES = new Set([
  'EAI_AGAIN', 'ECONNABORTED', 'ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH',
  'ENETUNREACH', 'ENOTFOUND', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET',
])
const RETRYABLE_HTTP_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504])

export class RetryableSourceError extends Error {
  constructor(message, options) {
    super(message, options)
    this.name = 'RetryableSourceError'
  }
}

function normalizeText(value) {
  return value
    .replace(/<br\s*\/?\s*>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;|&#x0*a0;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;|&#34;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim()
}

function isOfficialUrl(value) {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && ['cbr.ru', 'www.cbr.ru'].includes(url.hostname)
  } catch {
    return false
  }
}

function isValidDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value
}

function parseQuarterLink(href) {
  const url = new URL(href, STATISTICS_INDEX_URL)
  if (!isOfficialUrl(url.href)) return null
  const match = url.pathname.match(/^\/statistics\/ib\/review_([1-4])q_(\d{4})\/?$/i)
  if (!match) return null
  const quarter = Number(match[1])
  const year = Number(match[2])
  return {
    url: `https://www.cbr.ru${url.pathname.replace(/\/$/, '')}/`,
    quarter,
    year,
    period: `${QUARTERS[quarter - 1]} квартал ${year} года`,
    rowPeriod: `${QUARTERS[quarter - 1]} квартал ${year}`,
  }
}

export function discoverLatestReport(indexHtml) {
  if (typeof indexHtml !== 'string' || indexHtml.length < 100) {
    throw new Error('Индекс статистики Банка России пуст или слишком короток.')
  }
  const reports = new Map()
  for (const match of indexHtml.matchAll(/<a\b([^>]*)>/gi)) {
    const hrefMatch = match[1].match(/\bhref\s*=\s*(["'])(.*?)\1/i)
    if (!hrefMatch) continue
    const href = hrefMatch[2].replace(/&amp;/gi, '&')
    let report
    try {
      report = parseQuarterLink(href)
    } catch {
      continue
    }
    if (report) reports.set(report.url, report)
  }
  if (reports.size === 0) throw new Error('На официальном индексе не найдены ссылки на квартальные отчеты ОБДС.')
  return [...reports.values()].sort((left, right) => (right.year - left.year) || (right.quarter - left.quarter))[0]
}

function cellsFrom(row, tag) {
  return [...row.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'gi'))]
    .map((match) => normalizeText(match[1]))
}

function parseNumber(value, { integer = false } = {}) {
  const compact = value.replace(/[\s\u00a0\u202f]/g, '')
  if (!/^\d+(?:,\d+)?$/.test(compact)) throw new Error(`Не удалось разобрать число: «${value}»`)
  const number = Number(compact.replace(',', '.'))
  if (!Number.isFinite(number) || number <= 0 || (integer && !Number.isInteger(number))) {
    throw new Error(`Некорректное значение показателя: «${value}»`)
  }
  return number
}

export function extractPublicationDate(html) {
  const raw = html.match(/<[^>]*class=["'][^"']*\bnews-info-line_date\b[^"']*["'][^>]*>([\s\S]*?)<\/[^>]+>/i)?.[1]
  const dateText = raw ? normalizeText(raw).toLowerCase() : ''
  const match = dateText.match(/^(\d{1,2})\s+([а-я]+)\s+(\d{4})\s+года$/i)
  const months = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря']
  if (!match) throw new Error('Не удалось извлечь дату публикации отчета Банка России.')
  const month = months.indexOf(match[2]) + 1
  if (!month) throw new Error('Не удалось распознать месяц публикации отчета Банка России.')
  const date = `${match[3]}-${String(month).padStart(2, '0')}-${match[1].padStart(2, '0')}`
  if (!isValidDate(date)) throw new Error('Дата публикации отчета некорректна.')
  return date
}

export function extractIndicators(html, report) {
  const tableMatches = [...html.matchAll(/<table\b[^>]*class=["'][^"']*\btable-grid\b[^"']*["'][^>]*>([\s\S]*?)<\/table>/gi)]
  const matches = []

  for (const tableMatch of tableMatches) {
    const rows = [...tableMatch[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((match) => match[1])
    const header = rows.map((row) => cellsFrom(row, 'th')).find((cells) => (
      cells.some((cell) => /Количество ОБДС/i.test(cell))
      && cells.some((cell) => /Объем ОБДС/i.test(cell) && /тыс\.\s*руб\./i.test(cell))
    ))
    if (!header) continue

    const countIndex = header.findIndex((cell) => /Количество ОБДС/i.test(cell))
    const volumeIndex = header.findIndex((cell) => /Объем ОБДС/i.test(cell) && /тыс\.\s*руб\./i.test(cell))
    const periodIndex = header.findIndex((cell) => cell === '')
    if ([countIndex, volumeIndex, periodIndex].some((index) => index < 0)) continue

    for (const row of rows) {
      const cells = cellsFrom(row, 'td')
      if (cells[periodIndex] !== report.rowPeriod && cells[periodIndex] !== `${report.rowPeriod} года`) continue
      if (cells.length !== header.length) throw new Error(`В строке «${report.period}» изменилось количество столбцов.`)
      matches.push({
        operationCount: parseNumber(cells[countIndex], { integer: true }),
        volumeThousandsRubles: parseNumber(cells[volumeIndex]),
      })
    }
  }

  if (matches.length !== 1) {
    throw new Error(matches.length === 0
      ? `В официальном отчете не найдена однозначная строка «${report.period}».`
      : `В официальном отчете найдено несколько строк «${report.period}»; обновление остановлено.`)
  }
  const indicators = matches[0]
  if (indicators.operationCount > 100_000_000 || indicators.volumeThousandsRubles > 1_000_000_000_000) {
    throw new Error('Показатели вышли за допустимые пределы; прежние данные сохранены.')
  }
  return indicators
}

async function requestOfficialHtml(url, fetchImpl) {
  if (!isOfficialUrl(url)) throw new Error('Запрещен запрос к адресу вне официального домена Банка России.')
  let response
  try {
    response = await fetchImpl(url, {
      headers: { 'user-agent': 'NePopadis-StatisticsCollector/1.0 (educational project)' },
      signal: AbortSignal.timeout(10_000),
    })
  } catch (error) {
    const cause = error.cause ?? error
    if (RETRYABLE_NETWORK_CODES.has(cause.code) || (error instanceof TypeError && error.message === 'fetch failed') || error.name === 'TimeoutError') {
      throw new RetryableSourceError(`Сетевая ошибка при запросе к Банку России: ${cause.code ? `${cause.code}: ` : ''}${cause.message || error.message}`, { cause: error })
    }
    throw error
  }

  if (RETRYABLE_HTTP_STATUSES.has(response.status)) {
    await response.body?.cancel().catch(() => {})
    throw new RetryableSourceError(`Банк России временно ответил HTTP ${response.status}.`)
  }
  if (!response.ok) throw new Error(`Банк России вернул HTTP ${response.status}.`)
  if (!response.headers.get('content-type')?.toLowerCase().includes('text/html')) {
    throw new Error('Официальный источник вернул не HTML; данные не обновлены.')
  }
  if (!isOfficialUrl(response.url)) throw new Error('Официальный источник перенаправил запрос за пределы домена Банка России.')
  if (new URL(response.url).pathname.replace(/\/$/, '') !== new URL(url).pathname.replace(/\/$/, '')) {
    throw new Error('Банк России перенаправил запрос на другую страницу; отчетный период не подтвержден.')
  }
  const html = await response.text()
  if (html.length < 1_000 || html.length > 5_000_000) throw new Error('Размер страницы Банка России неожиданен; данные не обновлены.')
  return html
}

async function fetchWithRetries(url, fetchImpl, { maxAttempts, delay }) {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await requestOfficialHtml(url, fetchImpl)
    } catch (error) {
      if (!(error instanceof RetryableSourceError) || attempt === maxAttempts) {
        if (error instanceof RetryableSourceError) {
          throw new Error(`Не удалось получить официальный отчет после ${maxAttempts} попыток. Последняя причина: ${error.message}`, { cause: error })
        }
        throw error
      }
      await delay(attempt * 500)
    }
  }
  throw new Error('Не удалось получить страницу Банка России.')
}

export async function fetchLatestStatistics({ fetchImpl = fetch, maxAttempts = 3, delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
  const indexHtml = await fetchWithRetries(STATISTICS_INDEX_URL, fetchImpl, { maxAttempts, delay })
  const report = discoverLatestReport(indexHtml)
  const reportHtml = await fetchWithRetries(report.url, fetchImpl, { maxAttempts, delay })
  if (!/Операции\s+без\s+добровольного\s+согласия/i.test(normalizeText(reportHtml))) {
    throw new Error('Страница не содержит ожидаемый раздел об операциях без добровольного согласия клиентов.')
  }
  return {
    source: { title: SOURCE_TITLE, url: report.url, period: report.period, publishedAt: extractPublicationDate(reportHtml) },
    indicators: extractIndicators(reportHtml, report),
  }
}

export function validateStatisticsSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) throw new Error('Локальный файл статистики должен содержать JSON-объект.')
  if (snapshot.schemaVersion !== 1) throw new Error('Версия локального файла статистики неизвестна; исходный файл не изменен.')
  if (!snapshot.source || typeof snapshot.source !== 'object') throw new Error('В локальном файле отсутствует объект source.')
  if (!isOfficialUrl(snapshot.source.url)) throw new Error('В локальном файле указан некорректный или неофициальный источник.')
  if (typeof snapshot.source.period !== 'string' || !/^(I|II|III|IV) квартал \d{4} года$/.test(snapshot.source.period)) throw new Error('В локальном файле некорректный отчетный период.')
  if (!isValidDate(snapshot.source.publishedAt)) throw new Error('В локальном файле некорректна дата публикации источника.')
  if (typeof snapshot.source.fetchedAt !== 'string' || Number.isNaN(Date.parse(snapshot.source.fetchedAt))) throw new Error('В локальном файле некорректна дата получения данных.')
  const expected = {
    unauthorizedOperations: { label: 'Количество операций без добровольного согласия клиентов', unit: 'операций', integer: true },
    unauthorizedOperationsVolume: { label: 'Объем операций без добровольного согласия клиентов', unit: 'тыс. руб.', integer: false },
  }
  for (const [key, shape] of Object.entries(expected)) {
    const indicator = snapshot.indicators?.[key]
    if (!indicator || indicator.label !== shape.label || indicator.unit !== shape.unit) throw new Error(`В локальном файле отсутствует корректное поле indicators.${key}.`)
    if (!Number.isFinite(indicator.value) || indicator.value <= 0 || (shape.integer && !Number.isInteger(indicator.value))) {
      throw new Error(`В локальном файле некорректно числовое поле indicators.${key}.value.`)
    }
  }
  return snapshot
}

export async function readStatisticsSnapshot(outputPath) {
  let raw
  try {
    raw = await readFile(outputPath, 'utf8')
  } catch (error) {
    throw new Error(`Не удалось прочитать текущий снимок статистики (${error.code || error.message}); исходные данные не изменены.`)
  }
  let snapshot
  try {
    snapshot = JSON.parse(raw)
  } catch {
    throw new Error('Текущий JSON статистики поврежден; исходный файл не изменен.')
  }
  return validateStatisticsSnapshot(snapshot)
}

export function createStatisticsUpdate(previous, candidate, fetchedAt) {
  validateStatisticsSnapshot(previous)
  const { source, indicators } = candidate ?? {}
  if (!source || !isOfficialUrl(source.url) || !/^(I|II|III|IV) квартал \d{4} года$/.test(source.period) || !isValidDate(source.publishedAt)) {
    throw new Error('Получены неполные или некорректные данные официального источника; снимок не обновлен.')
  }
  if (!Number.isFinite(indicators?.operationCount) || indicators.operationCount <= 0 || !Number.isInteger(indicators.operationCount)) {
    throw new Error('Количество операций должно быть положительным целым числом.')
  }
  if (!Number.isFinite(indicators?.volumeThousandsRubles) || indicators.volumeThousandsRubles <= 0) {
    throw new Error('Объем операций должен быть положительным конечным числом.')
  }
  if (indicators.operationCount > 100_000_000 || indicators.volumeThousandsRubles > 1_000_000_000_000) {
    throw new Error('Показатели вышли за допустимые пределы; снимок не обновлен.')
  }
  if (typeof fetchedAt !== 'string' || Number.isNaN(Date.parse(fetchedAt))) throw new Error('Некорректная дата получения нового набора.')

  const candidateSnapshot = {
    schemaVersion: 1,
    source: { ...source, fetchedAt },
    indicators: {
      unauthorizedOperations: {
        ...previous.indicators.unauthorizedOperations,
        value: indicators.operationCount,
      },
      unauthorizedOperationsVolume: {
        ...previous.indicators.unauthorizedOperationsVolume,
        value: indicators.volumeThousandsRubles,
      },
    },
  }
  validateStatisticsSnapshot(candidateSnapshot)

  const changed = previous.source.period !== source.period
    || previous.indicators.unauthorizedOperations.value !== indicators.operationCount
    || previous.indicators.unauthorizedOperationsVolume.value !== indicators.volumeThousandsRubles
  if (!changed) return { changed: false, data: previous, candidateSnapshot, previous, candidate }

  return { changed: true, data: candidateSnapshot, candidateSnapshot, previous, candidate }
}

export function formatStatisticsChange(result) {
  if (!result.changed) return ''
  const oldCount = result.previous.indicators.unauthorizedOperations.value
  const newCount = result.data.indicators.unauthorizedOperations.value
  const oldVolume = result.previous.indicators.unauthorizedOperationsVolume.value
  const newVolume = result.data.indicators.unauthorizedOperationsVolume.value
  return [
    'Автоматическая проверка обнаружила изменение официальной статистики Банка России. Показатели подготовлены для ручной проверки; они не будут опубликованы в `main` без одобрения pull request.',
    '',
    `- Отчетный период: ${result.previous.source.period} → **${result.data.source.period}**`,
    `- Операции без добровольного согласия: ${oldCount.toLocaleString('ru-RU')} → **${newCount.toLocaleString('ru-RU')}** операций`,
    `- Объем операций: ${oldVolume.toLocaleString('ru-RU')} → **${newVolume.toLocaleString('ru-RU')}** тыс. руб.`,
    `- Официальная публикация: [${result.data.source.title}](${result.data.source.url})`,
    `- Дата публикации отчета: ${result.data.source.publishedAt}`,
    '',
    'Проверьте значения и отчетный период по источнику перед слиянием.',
  ].join('\n')
}

export async function writeStatisticsSnapshotAtomic(outputPath, data) {
  await mkdir(path.dirname(outputPath), { recursive: true })
  const temporaryPath = `${outputPath}.${process.pid}.tmp`
  try {
    await writeFile(temporaryPath, `${JSON.stringify(data, null, 2)}\n`, { flag: 'wx' })
    await rename(temporaryPath, outputPath)
  } catch (error) {
    await rm(temporaryPath, { force: true }).catch(() => {})
    throw error
  }
}

export async function updateStatistics({
  outputPath = DEFAULT_OUTPUT_PATH,
  fetchImpl = fetch,
  maxAttempts = 3,
  delay,
  now = () => new Date(),
  readSnapshot = readStatisticsSnapshot,
  writeSnapshot = writeStatisticsSnapshotAtomic,
} = {}) {
  const previous = await readSnapshot(outputPath)
  const candidate = await fetchLatestStatistics({ fetchImpl, maxAttempts, delay })
  const result = createStatisticsUpdate(previous, candidate, now().toISOString())
  if (result.changed) await writeSnapshot(outputPath, result.data)
  return { ...result, summary: formatStatisticsChange(result) }
}

export async function writeGithubOutput(result, outputPath = process.env.GITHUB_OUTPUT) {
  if (!outputPath) return
  const summary = result.summary || 'Новых значений и изменений отчетного периода нет; JSON и PR не изменены.'
  const delimiter = `CBR_STATS_${crypto.randomUUID().replaceAll('-', '')}`
  const period = result.data.source.period
  await appendFile(outputPath, [
    `changed=${result.changed}`,
    `period=${period}`,
    `candidatePeriod=${result.candidateSnapshot.source.period}`,
    `candidateOperationCount=${result.candidateSnapshot.indicators.unauthorizedOperations.value}`,
    `candidateVolume=${result.candidateSnapshot.indicators.unauthorizedOperationsVolume.value}`,
    `summary<<${delimiter}`,
    summary,
    delimiter,
    '',
  ].join('\n'))
}
