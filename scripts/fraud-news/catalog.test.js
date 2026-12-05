import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { matchScenarios, mergeCandidateCatalog, readCatalog, runCatalog, writeCatalogIfChanged } from './catalog.mjs'

const sample = (slug, title, source = 'МВД Медиа') => ({ id: slug, source, title, publishedAt: '2026-12-01T00:00:00.000Z', url: `https://${source === 'ТАСС' ? 'tass.ru' : source === 'Банк России' ? 'www.cbr.ru' : 'mvdmedia.ru'}/${slug}/`, description: 'Мошенники под видом сотрудников попросили перевести деньги по ссылке.' })
const temp = async () => mkdtemp(path.join(os.tmpdir(), 'fraud-catalog-'))

describe('candidate catalog', () => {
  it('creates stable structured records with source, category hints, scenario matches and review status', () => {
    const result = mergeCandidateCatalog({ schemaVersion: 1, candidates: [] }, [sample('a', 'Мошенники под видом сотрудников банка просят перевод')])
    const c = result.catalog.candidates[0]
    expect(c).toMatchObject({ status: 'needs_review', source: 'МВД Медиа', categoryHint: 'Банк и официальные лица' })
    expect(c.id).toBeTruthy(); expect(c.matchedScenarioIds.length).toBeGreaterThan(0)
  })
  it('deduplicates exact URLs and normalized titles but preserves merely similar items as marked', () => {
    const first = sample('first', 'Мошенники под видом банка просят перевести деньги')
    const result = mergeCandidateCatalog({ schemaVersion: 1, candidates: [] }, [first, first, sample('second', 'Мошенники под видом банка просят перевести деньги!')])
    expect(result.duplicates).toBe(2)
    expect(result.catalog.candidates).toHaveLength(1)
  })
  it('preserves manual statuses and notes and keeps rejected entries in history', () => {
    const old = mergeCandidateCatalog({ schemaVersion: 1, candidates: [] }, [sample('a', 'Мошенники под видом сотрудника банка просят перевод')]).catalog.candidates[0]
    old.status = 'rejected'; old.reviewNote = 'уже покрыто'
    const result = mergeCandidateCatalog({ schemaVersion: 1, candidates: [old] }, [sample('a', old.title)])
    expect(result.catalog.candidates[0]).toMatchObject({ status: 'rejected', reviewNote: 'уже покрыто' })
    expect(result.added).toBe(0)
  })
  it('keeps a manually reviewed status and note when a known candidate is collected again', async () => {
    const dir = await temp(); const file = path.join(dir, 'catalog.json')
    const item = sample('reviewed', 'Мошенники под видом сотрудника банка просят перевод')
    const collectors = { tass: async () => [], cbr: async () => [], mvd: async () => [item] }
    try {
      await runCatalog({ filePath: file, collectors })
      const current = await readCatalog(file)
      current.candidates[0].status = 'covered'
      current.candidates[0].reviewNote = 'Механика уже представлена существующим сценарием.'
      await writeCatalogIfChanged(file, current)

      const repeated = await runCatalog({ filePath: file, collectors })
      const result = await readCatalog(file)
      expect(repeated.changed).toBe(false)
      expect(repeated.duplicates).toBe(1)
      expect(result.candidates[0]).toMatchObject({ status: 'covered', reviewNote: 'Механика уже представлена существующим сценарием.' })
    } finally { await rm(dir, { recursive: true, force: true }) }
  })
  it('limits new items and produces stable output order', () => {
    const result = mergeCandidateCatalog({ schemaVersion: 1, candidates: [] }, [sample('a', 'Одна схема мошенничества'), sample('b', 'Другая схема обмана')], { maxNew: 1 })
    expect(result.added).toBe(1); expect(result.skipped).toBe(1)
  })
  it('keeps catalog unchanged on repeated identical run and tolerates a partial source failure', async () => {
    const dir = await temp(); const file = path.join(dir, 'catalog.json')
    try {
      const collectors = { tass: async () => [sample('a', 'Мошенники под видом банка требуют перевод', 'ТАСС')], cbr: async () => { throw new Error('offline') }, mvd: async () => [] }
      const first = await runCatalog({ filePath: file, collectors }); expect(first.added).toBe(1); expect(first.diagnostics['Банк России'].ok).toBe(false)
      const before = await readFile(file, 'utf8')
      const second = await runCatalog({ filePath: file, collectors }); expect(second.changed).toBe(false); expect(await readFile(file, 'utf8')).toBe(before)
    } finally { await rm(dir, { recursive: true, force: true }) }
  })
  it('accepts a file URL and creates its parent directory before writing', async () => {
    const dir = await temp(); const file = new URL(`file://${dir}/nested/catalog.json`)
    try {
      expect(await writeCatalogIfChanged(file, { schemaVersion: 1, candidates: [] })).toBe(true)
      expect(JSON.parse(await readFile(`${dir}/nested/catalog.json`, 'utf8'))).toEqual({ schemaVersion: 1, candidates: [] })
    } finally { await rm(dir, { recursive: true, force: true }) }
  })
  it('does not replace an existing catalog when all sources fail', async () => {
    const dir = await temp(); const file = path.join(dir, 'catalog.json')
    try {
      const initial = { schemaVersion: 1, candidates: [] }; await writeCatalogIfChanged(file, initial)
      const before = await readFile(file, 'utf8')
      const result = await runCatalog({ filePath: file, collectors: { tass: async () => { throw Error('x') }, cbr: async () => { throw Error('x') }, mvd: async () => { throw Error('x') } } })
      expect(result.changed).toBe(false); expect(await readFile(file, 'utf8')).toBe(before); expect(await readCatalog(file)).toEqual(initial)
    } finally { await rm(dir, { recursive: true, force: true }) }
  })
  it('matches signals only as review hints, not factual claims', () => {
    expect(matchScenarios({ ...sample('a', 'Мошенники рассылают фальшивые уведомления о посылке'), description: '' }).category).toBe('Посылки, покупки, QR')
  })
})


describe('real candidate analysis regression cases', () => {
  const real = [
    { title: 'Российские киберполицейские раскрыли новую схему мошенничества с имитацией взлома «Госуслуг»', description: 'Пользователям демонстрируют видеоанимацию с инсценировкой хищения персональных данных, сканирования СМС-сообщений и перехвата кодов авторизации.' },
    { title: 'Просят перезвонить «госслужащие» – это тревожный звоночек', description: '' },
    { title: 'Мошенники используют новую схему обмана с «заменой счета» в Центробанке', description: '' },
    { title: 'Кибермошенники похищают деньги с помощью рассылки «полезных» файлов', description: '' },
  ]
  it('classifies the four observed headlines without asserting unsupported actions', () => {
    const [hack, callback, account, files] = real.map((x) => matchScenarios(x))
    expect(hack.category).toBe('Банк и официальные лица')
    expect(hack.signals).not.toContain('запрашиваемое действие прямо описано')
    expect(callback.category).toBe('Банк и официальные лица')
    expect(callback.signals).toContain('прямо указана подмена роли/организации')
    expect(account.category).toBe('Банк и официальные лица')
    expect(account.similarScenarios).toEqual([])
    expect(files.category).toBeNull()
    expect(files.signals).toEqual([])
    expect(files.similarScenarios).toEqual([])
  })
  it('matches a specific account-warning scheme to the existing Gosuslugi scenario', () => {
    const result = matchScenarios({ title: 'Мошенники предупреждают о взломе аккаунта Госуслуг и просят перезвонить', description: '' })
    expect(result.similarScenarios.some((x) => x.id === 'bank-gosuslugi-after-delivery')).toBe(true)
  })
})

describe('refreshing analysis for known candidates', () => {
  const callback = sample('callback', 'Просят перезвонить «госслужащие» – это тревожный звоночек', 'Банк России')
  callback.description = ''
  const gosuslugiHack = sample('gosuslugi-hack', 'Российские киберполицейские раскрыли новую схему мошенничества с имитацией взлома «Госуслуг»')
  gosuslugiHack.description = 'Пользователям демонстрируют видеоанимацию с инсценировкой хищения персональных данных, сканирования СМС-сообщений и перехвата кодов авторизации.'

  it('recalculates stale category and unsupported action signal while preserving source fields and review decisions', () => {
    const oldCatalog = mergeCandidateCatalog({ schemaVersion: 1, candidates: [] }, [callback, gosuslugiHack]).catalog
    const oldCallback = oldCatalog.candidates.find((x) => x.url === callback.url)
    const oldHack = oldCatalog.candidates.find((x) => x.url === gosuslugiHack.url)
    Object.assign(oldCallback, { id: 'stable-callback-id', status: 'accepted', reviewNote: 'Проверено вручную', categoryHint: null })
    Object.assign(oldHack, { id: 'stable-hack-id', status: 'rejected', reviewNote: 'Отложено для оценки', matchedSignals: ['запрашиваемое действие упоминается в источнике'] })
    const callbackSourceFields = { source: oldCallback.source, title: oldCallback.title, publishedAt: oldCallback.publishedAt, url: oldCallback.url }
    const hackSourceFields = { source: oldHack.source, title: oldHack.title, publishedAt: oldHack.publishedAt, url: oldHack.url, summary: oldHack.summary }

    const result = mergeCandidateCatalog(oldCatalog, [callback, gosuslugiHack])
    const refreshedCallback = result.catalog.candidates.find((x) => x.id === 'stable-callback-id')
    const refreshedHack = result.catalog.candidates.find((x) => x.id === 'stable-hack-id')
    expect(result.added).toBe(0)
    expect(result.duplicates).toBe(2)
    expect(refreshedCallback).toMatchObject({
      id: 'stable-callback-id',
      status: 'accepted',
      reviewNote: 'Проверено вручную',
      categoryHint: 'Банк и официальные лица',
      ...callbackSourceFields,
    })
    expect(refreshedCallback.matchedSignals).toContain('канал явно указан: телефонный звонок')
    expect(refreshedCallback.matchedSignals).toContain('прямо указана подмена роли/организации')
    expect(refreshedHack).toMatchObject({ id: 'stable-hack-id', status: 'rejected', reviewNote: 'Отложено для оценки', ...hackSourceFields })
    expect(refreshedHack.matchedSignals).not.toContain('запрашиваемое действие упоминается в источнике')
    expect(refreshedHack.matchedSignals).not.toContain('запрашиваемое действие прямо описано')
  })

  it('writes refreshed analysis once and leaves the file untouched on an identical repeat', async () => {
    const dir = await temp()
    const file = path.join(dir, 'catalog.json')
    try {
      const old = mergeCandidateCatalog({ schemaVersion: 1, candidates: [] }, [callback]).catalog.candidates[0]
      old.categoryHint = null
      old.matchedSignals = ['запрашиваемое действие упоминается в источнике']
      await writeCatalogIfChanged(file, { schemaVersion: 1, candidates: [old] })
      const collectors = { tass: async () => [], cbr: async () => [callback], mvd: async () => [] }

      const first = await runCatalog({ filePath: file, collectors })
      const updatedText = await readFile(file, 'utf8')
      const updated = JSON.parse(updatedText).candidates[0]
      expect(first.changed).toBe(true)
      expect(updated.categoryHint).toBe('Банк и официальные лица')
      expect(updated.matchedSignals).not.toContain('запрашиваемое действие упоминается в источнике')

      const beforeRepeat = await stat(file)
      const second = await runCatalog({ filePath: file, collectors })
      const afterRepeat = await stat(file)
      expect(second.changed).toBe(false)
      expect(await readFile(file, 'utf8')).toBe(updatedText)
      expect(afterRepeat.ino).toBe(beforeRepeat.ino)
      expect(afterRepeat.mtimeMs).toBe(beforeRepeat.mtimeMs)
    } finally { await rm(dir, { recursive: true, force: true }) }
  })
})
