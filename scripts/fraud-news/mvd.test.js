import { readFile } from 'node:fs/promises'
import { describe, expect, it, vi } from 'vitest'
import { collectMvdPublications, collectMvdPublicationsWithDiagnostics, fetchMvdIndex, parseMvdIndex, classifyMvdPublication } from './mvd.mjs'
const fixture = await readFile(new URL('./fixtures/mvd-index.html', import.meta.url), 'utf8')
const response = (html, status = 200) => ({ ok: status === 200, status, text: async () => html })

describe('MVD news collector', () => {
  it('parses metadata, entities, summary and pagination indication', async () => {
    const result = await collectMvdPublicationsWithDiagnostics({ fetchImpl: vi.fn(async () => response(fixture)) })
    expect(result).toMatchObject({ status: 200, found: 3, valid: 3, relevant: 2, selected: 1, partialIndex: true })
    expect(result.publications[0]).toMatchObject({ source: 'МВД Медиа', publishedAt: '2026-12-04T00:00:00.000Z', title: 'Мошенники предложили работу и потребовали предоплату' })
  })
  it('rejects irrelevant crime and deduplicates canonical URLs', async () => {
    const items = await collectMvdPublications({ fetchImpl: vi.fn(async () => response(fixture)) })
    expect(items).toHaveLength(1)
    expect(items[0].url).toBe('https://mvdmedia.ru/news/operativnye-novosti/work-fraud/')
  })
  it('ignores menu links and keeps neighboring card fields isolated', async () => {
    const result = await collectMvdPublicationsWithDiagnostics({ fetchImpl: vi.fn(async () => response(fixture)) })
    expect(result.found).toBe(3)
    expect(result.publications[0].description).toContain('вакансию')
    expect(result.publications[0].description).not.toContain('Возбуждено уголовное дело')
    expect(result.publications).toHaveLength(1)
  })
  it('rejects a card without its own valid date', () => {
    expect(() => parseMvdIndex(fixture.replace('<div class="date">3 декабря 2026 г. в 10:00</div>', ''))).toThrow(/настоящей карточки/)
  })
  it('rejects malformed structure and invalid dates', () => {
    expect(() => parseMvdIndex('<html><body>oops</body></html>')).toThrow(/структура/)
    expect(() => parseMvdIndex('<html><h1>Новости</h1><a href="/news/category/a/">Схема мошенничества: перевод денег</a>')).toThrow(/контейнер/)
  })
  it('validates HTTP failures', async () => {
    await expect(fetchMvdIndex({ fetchImpl: vi.fn(async () => response('', 503)) })).rejects.toThrow('HTTP 503')
  })
})

describe('MVD relevance classification', () => {
  const item = (title, description = '') => ({ title, description })
  it('accepts an imitation of a Gosuslugi account hack for source review', () => {
    expect(classifyMvdPublication(item('Киберполицейские раскрыли схему мошенничества с имитацией взлома аккаунта Госуслуг'))).toMatchObject({ candidate: true, mechanismNeedsSourceReview: true })
  })
  it('rejects a courier report without the fraud mechanism', () => {
    expect(classifyMvdPublication(item('Задержан курьер аферистов')).candidate).toBe(false)
  })
  it('accepts social engineering with a concrete demand', () => {
    expect(classifyMvdPublication(item('Мошенники под видом сотрудников банка потребовали перевести деньги на безопасный счет')).candidate).toBe(true)
  })
  it('rejects a generic criminal case mention', () => {
    expect(classifyMvdPublication(item('Возбуждено уголовное дело о мошенничестве')).candidate).toBe(false)
  })
  it('accepts a concrete title with a short announcement and marks source review', async () => {
    expect(classifyMvdPublication(item('Мошенники используют поддельное уведомление от Госуслуг', 'Полиция предупреждает граждан.'))).toEqual({ candidate: true, mechanismNeedsSourceReview: true })
  })
  it('rejects a fraud word without enough information about the mechanism', () => {
    expect(classifyMvdPublication(item('Мошенничество расследуется', 'Подробности уголовного дела не сообщаются.')).candidate).toBe(false)
  })
})
