import { readFile, writeFile, rename, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { pathToFileURL, fileURLToPath } from 'node:url'
import scenarios from '../../src/data/scenarios.json' with { type: 'json' }
import { collectTassFraudNews } from './tass.mjs'
import { collectCbrFraudPublications } from './cbr.mjs'
import { collectMvdPublications } from './mvd.mjs'
import { classifyMvdPublication } from './mvd.mjs'

export const DEFAULT_CATALOG_PATH = fileURLToPath(new URL('../../materials/fraud-news-candidates.json', import.meta.url))
const toFilePath = (value) => value instanceof URL ? fileURLToPath(value) : value
export const REVIEW_STATUSES = ['needs_review', 'accepted', 'rejected', 'covered']
const MAX_NEW_PER_RUN = 20
const normTitle = (s) => s.toLocaleLowerCase('ru-RU').normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const idFor = (item) => createHash('sha256').update(item.url).digest('hex')
function tokens(s) { return new Set(normTitle(s).split(' ').filter((x) => x.length > 3)) }
function similarity(a, b) { const aa = tokens(a), bb = tokens(b); if (!aa.size || !bb.size) return 0; const common = [...aa].filter((x) => bb.has(x)).length; return common / new Set([...aa, ...bb]).size }

const WORDS = (value) => normTitle(value).split(' ').filter((x) => x.length > 2)
const stem = (word) => word.replace(/(иями|ями|ами|ого|ему|ыми|ими|ов|ев|ей|ом|ем|ой|ая|яя|ое|ее|ые|ие|ый|ий|ую|юю|ам|ям|ах|ях|а|я|ы|и|е|у|ю|ь)$/u, '')
const stemSet = (value) => new Set(WORDS(value).map(stem))
function evidenceFor(text) {
  const s = []
  if (/звон|позвон|телефон|перезвон/iu.test(text)) s.push('канал явно указан: телефонный звонок')
  if (/мессендж|соц.{0,8}сети|чат-бот|переписк/iu.test(text)) s.push('канал явно указан: сообщения/социальная сеть')
  if (/под видом|выдавал[аи]? себя|представил[аи]?сь|лже.?сотрудник|госслужащие/iu.test(text)) s.push('прямо указана подмена роли/организации')
  if (/имитац.{0,25}взлом|поддельн.{0,20}(?:сайт|уведомлен|сервис)|фальшив.{0,20}(?:сайт|уведомлен|сервис)|фишинг/iu.test(text)) s.push('прямо назван цифровой механизм обмана')
  if (/(?:попросил|потребовал|предложил|уговорил|просит|требуют).{0,90}(?:перевести|перевод|код|данные|установить|передать|оплатить|ввести)/iu.test(text)) s.push('запрашиваемое действие прямо описано')
  if (/срочно|немедленно|угрожа|иначе.{0,30}(?:штраф|блок|деньги)|не кладите трубку/iu.test(text)) s.push('давление/срочность прямо упомянуты')
  return s
}

export function matchScenarios(candidate, bank = scenarios) {
  const text = `${candidate.title} ${candidate.description ?? ''}`
  const lower = text.toLocaleLowerCase('ru-RU')
  const categoryRules = [
    ['Банк и официальные лица', /банк россии|центробанк|госуслуг|госслужащ|сотрудник.{0,15}банк|счет|счёт|взлом аккаунта/iu],
    ['Посылки, покупки, QR', /посылк|доставк|покупк|qr-код|предоплат|объявлени о продаж/iu],
    ['Работа и деньги', /ваканси|трудоустройств|подработк|заработок|работу и потреб/iu],
    ['Свои люди', /родственник|знакомый|друг попросил|социальной сети|мессенджер/iu],
    ['Поездки и жилье', /авиакомпан|бронировани|аренд.{0,15}квартир|отел|билет/iu],
  ]
  const category = categoryRules.find(([, re]) => re.test(text))?.[0] ?? null
  const candidateTerms = stemSet(`${candidate.title} ${candidate.description ?? ''}`)
  const stop = new Set(['мошенник','мошенничеств','схем','деньг','нов','госуслуг','публикац','счет','счёт','файл','файлa','похищ','кибермошенник'])
  for (const word of stop) candidateTerms.delete(word)
  const candidateFeatures = new Set(evidenceFor(text).map((x) => x.split(':')[0]))
  const scored = bank.map((scenario) => {
    const scenarioText = `${scenario.title} ${scenario.trigger ?? ''} ${scenario.channel ?? ''} ${scenario.rightAction ?? ''} ${scenario.messages?.map((m) => m.segments?.map((x) => x.text).join(' ')).join(' ') ?? ''} ${scenario.options?.map((o) => o.text).join(' ') ?? ''}`
    const scenarioTerms = stemSet(scenarioText)
    const overlap = [...candidateTerms].filter((term) => scenarioTerms.has(term) && term.length > 3)
    const ratio = overlap.length / Math.max(1, Math.min(candidateTerms.size, 12))
    const scenarioFeatures = new Set(evidenceFor(scenarioText).map((x) => x.split(':')[0]))
    const shared = [...candidateFeatures].filter((feature) => scenarioFeatures.has(feature)).length
    const score = Math.round((ratio * 0.65 + shared * 0.12) * 100) / 100
    return { id: scenario.id, title: scenario.title, category: scenario.category, score, matchedTerms: overlap.slice(0, 5), matchedFeatures: [...candidateFeatures].filter((f) => scenarioFeatures.has(f)) }
  }).filter((x) => x.score >= 0.24 && x.matchedTerms.length >= 2 && x.matchedFeatures.length >= 1)
    .sort((x, y) => y.score - x.score || x.id.localeCompare(y.id)).slice(0, 3)
  return { category, signals: evidenceFor(text), similarScenarios: scored }
}
export function normalizeCandidate(item, previous = null) {
  const url = item.url
  const id = previous?.id ?? idFor(item)
  const match = matchScenarios({ ...item, description: item.description ?? item.summary })
  const mvdClass = item.source === 'МВД Медиа' ? classifyMvdPublication(item) : null
  const status = previous?.status ?? 'needs_review'
  if (!REVIEW_STATUSES.includes(status)) throw new Error(`Недопустимый статус кандидата ${id}: ${status}`)
  return {
    id, source: item.source, title: item.title, publishedAt: item.publishedAt, url,
    ...(item.description ? { summary: [...item.description].slice(0, 400).join('') } : {}),
    categoryHint: match.category,
    relevanceReasons: item.source === 'МВД Медиа' && mvdClass?.mechanismNeedsSourceReview ? ['Возможная конкретная механика; первоисточник необходимо изучить для уточнения деталей.'] : ['Публикация прошла эвристическую тематическую фильтрацию источника; требуется ручная проверка.'],
    matchedScenarioIds: match.similarScenarios.map((x) => x.id),
    similarScenarios: match.similarScenarios,
    matchedSignals: match.signals,
    status,
    ...(previous?.reviewNote ? { reviewNote: previous.reviewNote } : {}),
  }
}

export function mergeCandidateCatalog(existing, incoming, { maxNew = MAX_NEW_PER_RUN } = {}) {
  const old = Array.isArray(existing?.candidates) ? existing.candidates : []
  const byUrl = new Map(old.map((x) => [x.url, x]))
  const byTitle = new Map(old.map((x) => [normTitle(x.title), x]))
  const candidates = [...old]
  let duplicates = 0, skipped = 0, added = 0
  const seenIncoming = new Set()
  const knownUrls = new Set(old.map((x) => x.url))
  const knownTitles = new Set(old.map((x) => normTitle(x.title)))
  const ordered = [...incoming].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || a.url.localeCompare(b.url) || normTitle(a.title).localeCompare(normTitle(b.title)))
  for (const item of ordered) {
    const title = normTitle(item.title), key = `${item.url}|${title}`
    if (seenIncoming.has(key)) { duplicates++; continue }
    seenIncoming.add(key)
    const previous = byUrl.get(item.url) ?? byTitle.get(title)
    if (previous) {
      duplicates++
      const refreshed = normalizeCandidate(item, previous)
      for (const field of ['categoryHint', 'relevanceReasons', 'matchedScenarioIds', 'similarScenarios', 'matchedSignals']) {
        previous[field] = refreshed[field]
      }
      continue
    }
    if (knownUrls.has(item.url) || knownTitles.has(title)) { duplicates++; continue }
    knownUrls.add(item.url); knownTitles.add(title)
    const maybe = old.find((x) => similarity(title, x.title) >= 0.72)
    if (added >= maxNew) { skipped++; continue }
    const next = normalizeCandidate(item)
    if (maybe) next.potentialDuplicateOf = maybe.id
    candidates.push(next); added++
  }
  candidates.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || a.id.localeCompare(b.id))
  return { catalog: { schemaVersion: 1, candidates }, added, duplicates, skipped }
}

export async function readCatalog(filePath) {
  filePath = toFilePath(filePath)
  try { const data = JSON.parse(await readFile(filePath, 'utf8')); if (data.schemaVersion !== 1 || !Array.isArray(data.candidates)) throw new Error('неверная схема'); return data }
  catch (error) { if (error.code === 'ENOENT') return { schemaVersion: 1, candidates: [] }; throw new Error(`Каталог кандидатов повреждён или недоступен: ${error.message}`) }
}
export async function writeCatalogIfChanged(filePath, catalog) {
  filePath = toFilePath(filePath)
  const serialized = `${JSON.stringify(catalog, null, 2)}\n`
  try { if (await readFile(filePath, 'utf8') === serialized) return false } catch (e) { if (e.code !== 'ENOENT') throw e }
  await mkdir(path.dirname(filePath), { recursive: true })
  const tmp = `${filePath}.tmp`
  await writeFile(tmp, serialized, { flag: 'w' }); await rename(tmp, filePath); return true
}

export async function runCatalog({ filePath = DEFAULT_CATALOG_PATH, collectors = {} } = {}) {
  const catalog = await readCatalog(filePath)
  const sources = [
    ['ТАСС', collectors.tass ?? collectTassFraudNews],
    ['Банк России', collectors.cbr ?? collectCbrFraudPublications],
    ['МВД Медиа', collectors.mvd ?? collectMvdPublications],
  ]
  const incoming = [], diagnostics = {}
  for (const [source, collect] of sources) {
    try { const items = await collect(); diagnostics[source] = { ok: true, found: items.length }; incoming.push(...items) }
    catch (error) { diagnostics[source] = { ok: false, error: error.message } }
  }
  if (!incoming.length && Object.values(diagnostics).some((x) => !x.ok)) return { ...mergeCandidateCatalog(catalog, []), diagnostics, changed: false }
  const merged = mergeCandidateCatalog(catalog, incoming)
  const changed = await writeCatalogIfChanged(filePath, merged.catalog)
  return { ...merged, diagnostics, changed }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const debug = process.argv.includes('--debug')
  runCatalog().then((result) => {
    if (debug) console.error(JSON.stringify({ sources: result.diagnostics, newCandidates: result.added, duplicates: result.duplicates, skipped: result.skipped, changed: result.changed }, null, 2))
    console.log(JSON.stringify(result.catalog, null, 2))
  }).catch((error) => { console.error(`Не удалось обновить каталог кандидатов: ${error.message}`); process.exitCode = 1 })
}
