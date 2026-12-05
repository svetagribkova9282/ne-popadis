import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'

export const TASS_RSS_URL = 'https://tass.ru/rss/v2.xml'
export const TASS_SOURCE = 'ТАСС'
const DEFAULT_TIMEOUT_MS = 10_000
const MAX_RESPONSE_BYTES = 2_000_000

function decodeXml(value) {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .trim()
}

function stripHtml(value) {
  const plainText = decodeXml(value).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
  return [...plainText].slice(0, 400).join('')
}

function tag(item, name) {
  const match = item.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`, 'i'))
  return match ? decodeXml(match[1]) : ''
}

export function canonicalizeUrl(value) {
  let url
  try {
    url = new URL(value)
  } catch {
    throw new Error(`Некорректный URL публикации: ${value}`)
  }
  if (url.protocol !== 'https:' || !['tass.ru', 'www.tass.ru'].includes(url.hostname)) {
    throw new Error(`URL публикации должен вести на официальный HTTPS-домен ТАСС: ${value}`)
  }
  url.hostname = 'tass.ru'
  url.hash = ''
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_.+|yclid|gclid|fbclid|from)$/i.test(key)) url.searchParams.delete(key)
  }
  url.searchParams.sort()
  return url.toString()
}

export function parseTassRss(xml) {
  if (typeof xml !== 'string' || !xml.trim() || xml.length > MAX_RESPONSE_BYTES) {
    throw new Error('RSS ТАСС пустой или превышает допустимый размер.')
  }
  if (!/<rss\b[^>]*version=["']2\.0["']/i.test(xml) || !/<channel\b/i.test(xml)) {
    throw new Error('Ответ ТАСС не является RSS 2.0 с каналом channel.')
  }

  const items = [...xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)].map((match) => match[1])
  if (!items.length) throw new Error('В RSS ТАСС не найдено ни одной записи item.')

  return items.map((item, index) => {
    const title = tag(item, 'title')
    const rawUrl = tag(item, 'link') || tag(item, 'guid')
    const rawDate = tag(item, 'pubDate')
    const descriptionMatch = item.match(/<description(?:\s[^>]*)?>([\s\S]*?)<\/description>/i)
    const description = descriptionMatch ? stripHtml(descriptionMatch[1]) : ''
    const publishedAt = new Date(rawDate)
    if (!title) throw new Error(`В записи RSS №${index + 1} отсутствует заголовок.`)
    if (!rawUrl) throw new Error(`В записи RSS №${index + 1} отсутствует URL.`)
    if (!rawDate || Number.isNaN(publishedAt.getTime())) throw new Error(`В записи RSS №${index + 1} некорректная дата.`)
    const url = canonicalizeUrl(rawUrl)
    return {
      id: createHash('sha256').update(url).digest('hex'),
      source: TASS_SOURCE,
      title,
      ...(description ? { description } : {}),
      publishedAt: publishedAt.toISOString(),
      url,
    }
  })
}

const TOPIC_GROUPS = [
  { signals: ['мошенн', 'аферист', 'обман'], require: 1 },
  { signals: ['фишинг', 'поддельн.*сайт', 'фальшив.*сайт'], require: 1 },
  { signals: ['лже.?сотрудник', 'под видом сотрудник', 'представил.*сотрудник'], require: 1 },
  { signals: ['перевод.*(деньг|средств)', '(деньг|средств).*перевод', 'безопасн.*счет'], require: 1 },
  { signals: ['покупк', 'предоплат', 'объявлени'], require: 1 },
  { signals: ['трудоустройств', 'заработ', 'ваканси'], require: 1 },
  { signals: ['родственник', 'знаком', 'социальн.*сет', 'мессенджер'], require: 1 },
]

export function isFraudRelated(publication) {
  const text = `${publication.title} ${publication.description ?? ''}`.toLocaleLowerCase('ru-RU')
  const hasFraud = /мошенн|аферист|обман|фишинг|киберпреступ|хищени[ея].{0,35}(деньг|средств)|выманил.{0,30}(деньг|средств)/iu.test(text)
  const hasMechanism = TOPIC_GROUPS.some(({ signals }) => signals.some((signal) => new RegExp(signal, 'iu').test(text)))
  const hasAction = /перевод|передал|передать|сообщил код|ввел код|перешел по ссылк|предоплат|установил приложени|оформил кредит|получил доступ|попросил.{0,30}(деньг|код|данн)/iu.test(text)
  const unrelatedContext = /международн|геополит|конфликт|уголовн.{0,20}дел|возбуждено уголовное дело/iu.test(publication.title) && !/схем|звон|перевод|фишинг|предоплат|под видом/iu.test(text)
  return hasFraud && hasMechanism && hasAction && !unrelatedContext
}

export function explainRelevance(publication) {
  const text = `${publication.title} ${publication.description ?? ''}`.toLocaleLowerCase('ru-RU')
  const fraudSignal = /мошенн|аферист|обман|фишинг|киберпреступ|хищени[ея].{0,35}(деньг|средств)|выманил.{0,30}(деньг|средств)/iu.test(text)
  if (!/мошенн|аферист|обман|фишинг|киберпреступ|хищени[ея].{0,35}(деньг|средств)|выманил.{0,30}(деньг|средств)/iu.test(text)) return 'нет явного признака мошенничества/обмана/фишинга'
  if (!TOPIC_GROUPS.some(({ signals }) => signals.some((signal) => new RegExp(signal, 'iu').test(text)))) return 'нет совпадения с тематическими механиками фильтра'
  if (!/перевод|передал|передать|сообщил код|ввел код|перешел по ссылк|предоплат|установил приложени|оформил кредит|получил доступ|попросил.{0,30}(деньг|код|данн)/iu.test(text)) return 'не найдено конкретного действия или просьбы, характерных для схемы'
  if (/международн|геополит|конфликт/iu.test(publication.title)) return 'упоминание относится к политическому контексту, не к пользовательской схеме'
  return 'прошла фильтр тематического признака и механики'
}

export function deduplicatePublications(publications) {
  const seen = new Set()
  return publications.filter((publication) => {
    const url = canonicalizeUrl(publication.url)
    const titleKey = publication.title.toLocaleLowerCase('ru-RU').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
    const key = `${url}\n${titleKey}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export async function fetchTassResponse({ fetchImpl = fetch, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const response = await fetchImpl(TASS_RSS_URL, {
    headers: { accept: 'application/rss+xml, application/xml, text/xml' },
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!response.ok) throw new Error(`ТАСС вернул HTTP ${response.status}.`)
  const xml = await response.text()
  return { status: response.status, xml, publications: parseTassRss(xml) }
}

export async function fetchTassPublications(options) {
  return (await fetchTassResponse(options)).publications
}

export async function collectTassFraudNews(options) {
  return deduplicatePublications((await fetchTassPublications(options)).filter(isFraudRelated))
}

export async function collectTassFraudNewsWithDiagnostics(options) {
  const { status, xml, publications } = await fetchTassResponse(options)
  const relevant = publications.filter(isFraudRelated)
  const unique = deduplicatePublications(relevant)
  return { status, rssEntries: [...xml.matchAll(/<item(?:\s[^>]*)?>/gi)].length, validRecords: publications.length, relevantCount: relevant.length, afterDeduplication: unique.length, rejected: publications.filter((item) => !isFraudRelated(item)).slice(0, 10).map((item) => ({ title: item.title, reason: explainRelevance(item) })), publications: unique }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const debug = process.argv.includes('--debug')
  const run = debug ? collectTassFraudNewsWithDiagnostics : async () => ({ publications: await collectTassFraudNews() })
  run().then((result) => {
    if (debug) {
      const { publications, ...diagnostics } = result
      console.error(JSON.stringify({ ...diagnostics, duplicatesRemoved: diagnostics.relevantCount - diagnostics.afterDeduplication }, null, 2))
      console.log(JSON.stringify(publications, null, 2))
    } else console.log(JSON.stringify(result.publications, null, 2))
  }).catch((error) => {
    console.error(`Не удалось собрать публикации ТАСС: ${error.message}`)
    process.exitCode = 1
  })
}
