import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outputPath = path.join(root, 'src/data/fraud-statistics.json')
const sourceUrl = 'https://www.cbr.ru/statistics/ib/review_1q_2026/'
const expectedPeriod = 'I квартал 2026 года'
const sourceTitle = 'Обзор отчетности об инцидентах информационной безопасности при переводе денежных средств — Банк России'
const maxAttempts = 3
const retryableNetworkCodes = new Set([
  'EAI_AGAIN', 'ECONNABORTED', 'ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH',
  'ENETUNREACH', 'ENOTFOUND', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET',
])
const retryableHttpStatuses = new Set([408, 425, 429, 500, 502, 503, 504])

class RetryableSourceError extends Error {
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

function extractPublicationDate(html) {
  const raw = html.match(/<[^>]*class=["'][^"']*\bnews-info-line_date\b[^"']*["'][^>]*>([\s\S]*?)<\/[^>]+>/i)?.[1]
  const dateText = raw ? normalizeText(raw).toLowerCase() : ''
  const match = dateText.match(/^(\d{1,2})\s+([а-я]+)\s+(\d{4})\s+года$/i)
  const months = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря']
  if (!match) throw new Error('Не удалось извлечь дату публикации отчета')
  const month = months.indexOf(match[2]) + 1
  if (!month) throw new Error('Не удалось распознать месяц публикации отчета')
  return `${match[3]}-${String(month).padStart(2, '0')}-${match[1].padStart(2, '0')}`
}

function extractIndicators(html) {
  const tableMatches = [...html.matchAll(/<table\b[^>]*class=["'][^"']*\btable-grid\b[^"']*["'][^>]*>([\s\S]*?)<\/table>/gi)]

  for (const tableMatch of tableMatches) {
    const table = tableMatch[1]
    const rows = [...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((match) => match[1])
    const header = rows.map((row) => cellsFrom(row, 'th')).find((cells) => (
      cells.some((cell) => /Количество ОБДС/i.test(cell))
      && cells.some((cell) => /Объем ОБДС/i.test(cell) && /тыс\. руб\./i.test(cell))
    ))

    if (!header) continue

    const countIndex = header.findIndex((cell) => /Количество ОБДС/i.test(cell))
    const volumeIndex = header.findIndex((cell) => /Объем ОБДС/i.test(cell) && /тыс\. руб\./i.test(cell))
    const periodIndex = header.findIndex((cell) => cell === '')
    if (countIndex < 0 || volumeIndex < 0 || periodIndex < 0) continue

    const targetRow = rows
      .map((row) => cellsFrom(row, 'td'))
      .find((cells) => cells[periodIndex] === expectedPeriod)

    if (!targetRow) continue
    if (targetRow.length !== header.length) throw new Error('В строке отчета изменилось количество столбцов')

    const operationCount = parseNumber(targetRow[countIndex], { integer: true })
    const volumeThousandsRubles = parseNumber(targetRow[volumeIndex])
    if (operationCount > 100_000_000 || volumeThousandsRubles > 1_000_000_000_000) {
      throw new Error('Показатели выходят за допустимые пределы; данные не обновлены')
    }

    return { operationCount, volumeThousandsRubles }
  }

  throw new Error(`В отчете не найдена ожидаемая таблица и строка «${expectedPeriod}»`)
}

async function fetchReport() {
  let response
  try {
    response = await fetch(sourceUrl, {
      headers: { 'user-agent': 'NePopadis-StatisticsCollector/1.0 (educational project)' },
      signal: AbortSignal.timeout(10_000),
    })
  } catch (error) {
    const cause = error.cause ?? error
    const code = cause.code
    if (retryableNetworkCodes.has(code) || (error instanceof TypeError && error.message === 'fetch failed') || error.name === 'TimeoutError') {
      const reason = `${code ? `${code}: ` : ''}${cause.message || error.message}`
      throw new RetryableSourceError(`Сетевая ошибка при запросе к Банку России (${reason})`, { cause: error })
    }
    throw error
  }

  if (retryableHttpStatuses.has(response.status)) {
    await response.body?.cancel().catch(() => {})
    throw new RetryableSourceError(`Банк России временно ответил HTTP ${response.status}`)
  }
  if (!response.ok) throw new Error(`Банк России вернул HTTP ${response.status}`)
  if (!response.headers.get('content-type')?.toLowerCase().includes('text/html')) {
    throw new Error('Источник вернул ответ, отличный от HTML; данные не обновлены')
  }
  if (!['cbr.ru', 'www.cbr.ru'].includes(new URL(response.url).hostname)) {
    throw new Error('Запрос перенаправлен за пределы домена Банка России')
  }

  const html = await response.text()
  if (html.length < 10_000 || html.length > 5_000_000) {
    throw new Error('Неожиданный размер страницы; данные не обновлены')
  }
  return html
}

async function fetchReportWithRetries() {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await fetchReport()
    } catch (error) {
      if (!(error instanceof RetryableSourceError)) throw error
      if (attempt === maxAttempts) {
        throw new Error(`Не удалось получить отчет Банка России после ${maxAttempts} попыток. Последняя причина: ${error.message}`, { cause: error })
      }

      const delayMs = attempt * 500
      console.warn(`Попытка ${attempt}/${maxAttempts} не удалась: ${error.message}. Повтор через ${delayMs} мс.`)
      await new Promise((resolve) => setTimeout(resolve, delayMs))
    }
  }

  throw new Error('Не удалось получить отчет Банка России')
}

async function update() {
  const html = await fetchReportWithRetries()
  const indicators = extractIndicators(html)
  const publishedAt = extractPublicationDate(html)
  const previous = await readFile(outputPath, 'utf8').then((text) => JSON.parse(text)).catch(() => null)
  const fetchedAt = new Date().toISOString()
  const data = {
    schemaVersion: 1,
    source: {
      title: sourceTitle,
      url: sourceUrl,
      period: expectedPeriod,
      publishedAt,
      fetchedAt,
    },
    indicators: {
      unauthorizedOperations: {
        label: 'Количество операций без добровольного согласия клиентов',
        value: indicators.operationCount,
        unit: 'операций',
      },
      unauthorizedOperationsVolume: {
        label: 'Объем операций без добровольного согласия клиентов',
        value: indicators.volumeThousandsRubles,
        unit: 'тыс. руб.',
      },
    },
  }

  if (previous && previous.schemaVersion !== 1) throw new Error('Версия существующего набора данных неизвестна; файл не заменен')

  await mkdir(path.dirname(outputPath), { recursive: true })
  const temporaryPath = `${outputPath}.${process.pid}.tmp`
  try {
    await writeFile(temporaryPath, `${JSON.stringify(data, null, 2)}\n`, { flag: 'wx' })
    await rename(temporaryPath, outputPath)
  } catch (error) {
    await rm(temporaryPath, { force: true }).catch(() => {})
    throw error
  }

  console.log(`Обновлена статистика Банка России: ${expectedPeriod}`)
  console.log(`Операции без добровольного согласия: ${indicators.operationCount.toLocaleString('ru-RU')}`)
  console.log(`Объем: ${indicators.volumeThousandsRubles.toLocaleString('ru-RU')} тыс. руб.`)
  console.log(`Источник: ${sourceUrl}`)
  console.log(`Получено: ${new Date(fetchedAt).toLocaleString('ru-RU')}`)
}

update().catch((error) => {
  console.error(`Не удалось обновить статистику: ${error.message}`)
  process.exitCode = 1
})
