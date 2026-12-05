import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'

export const CBR_INDEX_URL = 'https://www.cbr.ru/information_security/pmp/'
export const CBR_SOURCE = 'Банк России'
const TIMEOUT_MS = 10_000
const MAX_BYTES = 2_000_000
const FRAUD_PATH = /\/information_security\/pmp\/typical_fraudulent_schemes\//i

function decode(value) {
  return value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&nbsp;|&#160;/gi, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>').replace(/&quot;|&ldquo;|&rdquo;/gi, '"').replace(/&laquo;/gi, '«').replace(/&raquo;/gi, '»').replace(/&ndash;|&mdash;/gi, (entity) => entity.toLowerCase() === '&ndash;' ? '–' : '—').replace(/&#39;|&apos;|&lsquo;|&rsquo;/gi, "'")
}
function text(value) { return decode(value.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim() }
function dateFrom(value) {
  const match = value.match(/\b(\d{2})\.(\d{2})\.(\d{4})\b/)
  if (!match) return null
  const [, dd, mm, yyyy] = match
  const date = new Date(`${yyyy}-${mm}-${dd}T00:00:00.000Z`)
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== `${yyyy}-${mm}-${dd}` ? null : date.toISOString()
}

export function canonicalizeCbrUrl(value) {
  let url
  try { url = new URL(value, CBR_INDEX_URL) } catch { throw new Error(`Некорректная ссылка Банка России: ${value}`) }
  if (url.protocol !== 'https:' || !['cbr.ru', 'www.cbr.ru'].includes(url.hostname) || !FRAUD_PATH.test(url.pathname)) {
    throw new Error(`Ссылка публикации должна вести на официальный индекс схем Банка России: ${value}`)
  }
  url.hostname = 'www.cbr.ru'; url.hash = ''
  for (const key of [...url.searchParams.keys()]) if (/^(utm_.+|yclid|gclid|fbclid|from)$/i.test(key)) url.searchParams.delete(key)
  url.searchParams.sort()
  return url.toString()
}

export function parseCbrIndex(html) {
  if (typeof html !== 'string' || !html.trim() || html.length > MAX_BYTES) throw new Error('Индекс Банка России пустой или превышает допустимый размер.')
  if (!/<html\b/i.test(html) || !/Мошеннические схемы/i.test(text(html))) throw new Error('Не найдена ожидаемая HTML-структура индекса «Мошеннические схемы».')
  const anchors = [...html.matchAll(/<a\b([^>]*)href=["']([^"']+)["']([^>]*)>([\s\S]*?)<\/a>/gi)]
    .filter((m) => FRAUD_PATH.test(m[2]))
  if (!anchors.length) throw new Error('В индексе не найдены ссылки на материалы схем; возможно, разметка изменилась.')
  return anchors.map((match, index) => {
    const offset = match.index
    const before = html.slice(Math.max(0, offset - 500), offset)
    const dateMatches = [...before.matchAll(/\b\d{2}\.\d{2}\.\d{4}\b/g)]
    const publishedAt = dateMatches.length ? dateFrom(dateMatches.at(-1)[0]) : null
    const title = text(match[4])
    if (!title) throw new Error(`У материала Банка России №${index + 1} отсутствует заголовок.`)
    if (!publishedAt) throw new Error(`У материала «${title}» отсутствует корректная дата публикации в доступном HTML.`)
    const url = canonicalizeCbrUrl(match[2])
    return { id: createHash('sha256').update(url).digest('hex'), source: CBR_SOURCE, title, publishedAt, url }
  })
}

export function deduplicateCbrPublications(items) {
  const seen = new Set()
  return items.filter((item) => { if (seen.has(item.url)) return false; seen.add(item.url); return true })
}

export async function fetchCbrIndex({ fetchImpl = fetch, timeoutMs = TIMEOUT_MS } = {}) {
  const response = await fetchImpl(CBR_INDEX_URL, { headers: { accept: 'text/html' }, signal: AbortSignal.timeout(timeoutMs) })
  if (!response.ok) throw new Error(`Банк России вернул HTTP ${response.status}.`)
  const html = await response.text()
  return { status: response.status, html }
}

export async function collectCbrFraudPublications(options) {
  const { html } = await fetchCbrIndex(options)
  return deduplicateCbrPublications(parseCbrIndex(html))
}

export async function collectCbrFraudPublicationsWithDiagnostics(options) {
  const { status, html } = await fetchCbrIndex(options)
  const parsed = parseCbrIndex(html)
  const unique = deduplicateCbrPublications(parsed)
  return { status, found: [...html.matchAll(/<a\b[^>]*href=["'][^"']*\/information_security\/pmp\/typical_fraudulent_schemes\//gi)].length, valid: parsed.length, selected: unique.length, partialIndex: /Загрузить еще/i.test(text(html)), publications: unique }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const debug = process.argv.includes('--debug')
  const run = debug ? collectCbrFraudPublicationsWithDiagnostics : async () => ({ publications: await collectCbrFraudPublications() })
  run().then((result) => {
    if (debug) { const { publications, ...diagnostics } = result; console.error(JSON.stringify(diagnostics, null, 2)); console.log(JSON.stringify(publications, null, 2)) }
    else console.log(JSON.stringify(result.publications, null, 2))
  }).catch((error) => { console.error(`Не удалось собрать публикации Банка России: ${error.message}`); process.exitCode = 1 })
}
