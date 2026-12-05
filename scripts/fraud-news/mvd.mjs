import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'

export const MVD_INDEX_URL = 'https://mvdmedia.ru/news/'
export const MVD_SOURCE = 'МВД Медиа'
const TIMEOUT_MS = 10_000
const MAX_BYTES = 2_000_000

function decode(value) {
  return value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&nbsp;|&#160;/gi, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>').replace(/&quot;|&ldquo;|&rdquo;/gi, '"')
    .replace(/&laquo;/gi, '«').replace(/&raquo;/gi, '»').replace(/&ndash;/gi, '–').replace(/&mdash;/gi, '—')
    .replace(/&#39;|&apos;/gi, "'")
}
function clean(value, max = 400) { return [...decode(value.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim()].slice(0, max).join('') }
function attr(tag, name) { return tag.match(new RegExp(`\\b${name}=["']([^"']+)["']`, 'i'))?.[1] ?? '' }
function dateFrom(value) {
  const match = value.match(/\b(\d{1,2})\s+([А-Яа-яЁё]+)\s+(\d{4})\s*(?:г\.?|года)?(?:\s+в\s+\d{1,2}:\d{2})?/i)
  if (!match) return null
  const months = { января:1, февраля:2, марта:3, апреля:4, мая:5, июня:6, июля:7, августа:8, сентября:9, октября:10, ноября:11, декабря:12 }
  const month = months[match[2].toLocaleLowerCase('ru-RU')]
  if (!month) return null
  const iso = `${match[3]}-${String(month).padStart(2,'0')}-${String(match[1]).padStart(2,'0')}`
  const date = new Date(`${iso}T00:00:00.000Z`)
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0,10) !== iso ? null : date.toISOString()
}

export function canonicalizeMvdUrl(value) {
  let url
  try { url = new URL(value, MVD_INDEX_URL) } catch { throw new Error(`Некорректная ссылка МВД Медиа: ${value}`) }
  if (url.protocol !== 'https:' || !['mvdmedia.ru', 'www.mvdmedia.ru'].includes(url.hostname) || !url.pathname.startsWith('/news/')) throw new Error(`Ссылка должна вести на официальный раздел новостей МВД Медиа: ${value}`)
  url.hostname = 'mvdmedia.ru'; url.hash = ''
  for (const key of [...url.searchParams.keys()]) if (/^(utm_.+|yclid|gclid|fbclid|from|pagen_\d+)$/i.test(key)) url.searchParams.delete(key)
  url.searchParams.sort(); return url.toString()
}

const FRAUD = /мошенн|мошеннич|аферист|обман|киберпреступ/iu
const CONCRETE_MECHANIC = /имитац.{0,30}(?:взлом|аккаунт|госуслуг)|поддельн.{0,25}(?:уведомлен|сервис|сайт|сообщен)|фальшив.{0,25}(?:уведомлен|сервис|сайт)|выдава(?:я|ли) себя|под видом.{0,50}(?:сотрудник|банк|госуслуг|организац)|безопасн.{0,15}счет|предоплат|фишинг|схем.{0,35}(?:перевод|код|сайт|звон)/iu
const SPECIFIC_ACTION = /перевод|перевести|передал|забрал|предоплат|установил|сообщил|ввел|ввёл|оформил|получил доступ|попросил|уговорил|выманил|похитил|требовал|потребовал/iu
const DELIVERY_OR_CASE_ONLY = /курьер|задержан|задержали|расследу|возвратил|вернули деньги/iu

export function classifyMvdPublication(item) {
  const content = `${item.title} ${item.description ?? ''}`
  const fraudSignal = FRAUD.test(content)
  const concreteMechanic = CONCRETE_MECHANIC.test(content)
  const actionDetails = SPECIFIC_ACTION.test(content)
  const hasOnlyCaseContext = DELIVERY_OR_CASE_ONLY.test(content) && !concreteMechanic && !/по указанию.{0,50}(?:перевести|передать|забрать)|предоплат|под видом/iu.test(content)
  const candidate = fraudSignal && (concreteMechanic || (actionDetails && /объявлени|предоплат|по указанию|под видом|перевод|код|счет|счёт/iu.test(content))) && !hasOnlyCaseContext
  return { candidate, mechanismNeedsSourceReview: candidate && !actionDetails }
}
export function isMvdFraudScheme(item) { return classifyMvdPublication(item).candidate }
export function explainMvdRejection(item) {
  const result = classifyMvdPublication(item)
  const content = `${item.title} ${item.description ?? ''}`
  if (!FRAUD.test(content)) return 'нет явного признака мошенничества или обмана'
  if (result.candidate && result.mechanismNeedsSourceReview) return 'возможная конкретная механика; первоисточник нужно изучить для уточнения действий'
  if (!CONCRETE_MECHANIC.test(content) && DELIVERY_OR_CASE_ONLY.test(content)) return 'описан эпизод/курьер/расследование без конкретной схемы обмана'
  if (!CONCRETE_MECHANIC.test(content) && !SPECIFIC_ACTION.test(content)) return 'не описана конкретная механика или действие'
  if (!result.candidate) return 'недостаточно признаков конкретной пользовательской схемы'
  return 'прошла тематическую фильтрацию'
}
export function parseMvdIndex(html) {
  if (typeof html !== 'string' || !html.trim() || html.length > MAX_BYTES) throw new Error('Индекс МВД Медиа пустой или слишком большой.')
  if (!/<html\b/i.test(html) || !/<h1[^>]*>\s*Новости\s*<\/h1>/i.test(html)) throw new Error('Не найдена ожидаемая структура страницы новостей МВД Медиа.')
  // The live Bitrix index wraps each card in .grid-news-col[id^="bx_"]; nav links
  // also point under /news/, so href-only scanning incorrectly treated menu labels as stories.
  const starts = [...html.matchAll(/<div\b(?=[^>]*\bclass=["'][^"']*\bgrid-news-col\b)(?=[^>]*\bid=["']bx_[^"']+["'])[^>]*>/gi)]
  if (!starts.length) throw new Error('Не найдены контейнеры карточек .grid-news-col с ID Bitrix; структура страницы изменилась.')
  const records = starts.map((match, index) => {
    const blockEnd = starts[index + 1]?.index ?? html.length
    const block = html.slice(match.index, blockEnd)
    const nameBlock = block.match(/<div\b[^>]*class=["'][^"']*\bname\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1]
    const titleAnchor = nameBlock?.match(/<a\b([^>]*)href=["']([^"']+)["']([^>]*)>([\s\S]*?)<\/a>/i)
    if (!titleAnchor) throw new Error(`В карточке МВД Медиа №${index + 1} отсутствует заголовок-ссылка.`)
    const title = clean(titleAnchor[4], 300)
    const dateText = block.match(/<div\b[^>]*class=["'][^"']*\bdate\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1]
    const publishedAt = dateText && dateFrom(clean(dateText))
    if (!publishedAt) throw new Error(`У настоящей карточки МВД Медиа №${index + 1} «${title}» отсутствует корректная дата.`)
    const url = canonicalizeMvdUrl(titleAnchor[2])
    const description = clean(block.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i)?.[1] ?? '', 400)
    return { id: createHash('sha256').update(url).digest('hex'), source: MVD_SOURCE, title, publishedAt, url, ...(description ? { description } : {}) }
  })
  return records
}
export function deduplicateMvdPublications(items) {
  const seen = new Set()
  return items.filter((item) => { if (seen.has(item.url)) return false; seen.add(item.url); return true })
}
export async function fetchMvdIndex({ fetchImpl = fetch, timeoutMs = TIMEOUT_MS } = {}) {
  const response = await fetchImpl(MVD_INDEX_URL, { headers: { accept: 'text/html' }, signal: AbortSignal.timeout(timeoutMs) })
  if (!response.ok) throw new Error(`МВД Медиа вернул HTTP ${response.status}.`)
  const html = await response.text()
  return { status: response.status, html }
}
export async function collectMvdPublications(options) { return deduplicateMvdPublications(parseMvdIndex((await fetchMvdIndex(options)).html)).filter(isMvdFraudScheme) }
export async function collectMvdPublicationsWithDiagnostics(options) {
  const { status, html } = await fetchMvdIndex(options)
  const parsed = parseMvdIndex(html), relevant = parsed.filter(isMvdFraudScheme), publications = deduplicateMvdPublications(relevant)
  return { status, found: [...html.matchAll(/<div\b(?=[^>]*\bclass=["'][^"']*\bgrid-news-col\b)(?=[^>]*\bid=["']bx_[^"']+["'])[^>]*>/gi)].length, valid: parsed.length, relevant: relevant.length, selected: publications.length, partialIndex: /\?PAGEN_\d+=\d+/i.test(html) || /загрузить еще|показать еще/i.test(clean(html)), rejected: parsed.filter((item) => !isMvdFraudScheme(item)).slice(0, 10).map((item) => ({ title: item.title, reason: explainMvdRejection(item) })), publications }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const debug = process.argv.includes('--debug')
  const run = debug ? collectMvdPublicationsWithDiagnostics : async () => ({ publications: await collectMvdPublications() })
  run().then((result) => { if (debug) { const { publications, ...diagnostics } = result; console.error(JSON.stringify(diagnostics, null, 2)); console.log(JSON.stringify(publications, null, 2)) } else console.log(JSON.stringify(result.publications, null, 2)) })
    .catch((error) => { console.error(`Не удалось собрать публикации МВД Медиа: ${error.message}`); process.exitCode = 1 })
}
