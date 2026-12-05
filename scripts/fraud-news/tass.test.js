import { readFile } from 'node:fs/promises'
import { describe, expect, it, vi } from 'vitest'
import { collectTassFraudNews, collectTassFraudNewsWithDiagnostics, deduplicatePublications, fetchTassPublications, parseTassRss } from './tass.mjs'

const fixture = await readFile(new URL('./fixtures/tass.xml', import.meta.url), 'utf8')

describe('TASS fraud news collector', () => {
  it('parses metadata, filters irrelevant news, canonicalizes URL and removes duplicate items', () => {
    const items = parseTassRss(fixture)
    expect(items).toHaveLength(3)
    expect(items[0]).toMatchObject({ source: 'ТАСС', title: expect.stringContaining('Мошенники'), publishedAt: '2025-12-01T07:00:00.000Z', url: 'https://tass.ru/proisshestviya/123' })
    expect(deduplicatePublications(items)).toHaveLength(2)
    expect(deduplicatePublications(items).filter((item) => /мошенн|аферист|обман/iu.test(item.title))).toHaveLength(1)
  })

  it('rejects malformed RSS and invalid required fields', () => {
    expect(() => parseTassRss('<html>error</html>')).toThrow(/RSS 2\.0/)
    expect(() => parseTassRss('<rss version="2.0"><channel><item><title>x</title></item></channel></rss>')).toThrow(/URL/)
  })

  it('validates HTTP responses and uses a timeout signal', async () => {
    const fetchImpl = vi.fn(async (_url, init) => {
      expect(init.signal).toBeDefined()
      return { ok: true, text: async () => fixture }
    })
    expect(await fetchTassPublications({ fetchImpl })).toHaveLength(3)
    await expect(fetchTassPublications({ fetchImpl: vi.fn(async () => ({ ok: false, status: 503 })) })).rejects.toThrow('HTTP 503')
  })

  it('returns only fraud-related publications from the feed', async () => {
    const result = await collectTassFraudNews({ fetchImpl: vi.fn(async () => ({ ok: true, text: async () => fixture })) })
    expect(result).toHaveLength(1)
    expect(result[0].url).toBe('https://tass.ru/proisshestviya/123')
  })
})

describe('TASS description regression coverage', () => {
  const rss = (title, description = undefined) => `<rss version="2.0"><channel><item><title>${title}</title><link>https://tass.ru/news/999</link><pubDate>Mon, 01 Dec 2025 10:00:00 +0300</pubDate>${description === undefined ? '' : `<description>${description}</description>`}</item></channel></rss>`

  it('finds a useful fraud scheme described only in the description', async () => {
    const xml = rss('Полиция расследует произошедшее', '<![CDATA[Мошенники разместили объявление о продаже и потребовали предоплату переводом до отправки товара.]]>')
    const items = parseTassRss(xml)
    expect(items[0].description).toContain('предоплату')
    expect(await collectTassFraudNews({ fetchImpl: vi.fn(async () => ({ ok: true, text: async () => xml })) })).toHaveLength(1)
  })

  it('accepts a sufficiently specific title without description', async () => {
    const xml = rss('Мошенники выманили деньги у покупателей по схеме с предоплатой')
    expect(parseTassRss(xml)[0]).not.toHaveProperty('description')
    expect(await collectTassFraudNews({ fetchImpl: vi.fn(async () => ({ ok: true, text: async () => xml })) })).toHaveLength(1)
  })

  it('decodes CDATA, HTML tags and XML entities into plain text', () => {
    const item = parseTassRss(rss('Новость', '<![CDATA[<p>Аферисты &amp; мошенники попросили перевести деньги за <b>покупку</b>.</p>]]>'))[0]
    expect(item.description).toBe('Аферисты & мошенники попросили перевести деньги за покупку .')
    expect(item.description).not.toMatch(/[<>]/)
  })

  it.each([undefined, ''])('allows missing or empty description (%s)', (description) => {
    expect(parseTassRss(rss('Обычная публикация', description))[0]).not.toHaveProperty('description')
  })

  it('rejects a generic mention of fraud without a playable mechanism', async () => {
    const xml = rss('Мошенничество расследуется', 'Возбуждено уголовное дело. Подробности схемы не сообщаются.')
    expect(await collectTassFraudNews({ fetchImpl: vi.fn(async () => ({ ok: true, text: async () => xml })) })).toEqual([])
  })

  it('limits announcements to 400 Unicode code points without splitting a surrogate pair', () => {
    const text = `${'А'.repeat(399)}😀${'Б'.repeat(20)}`
    const item = parseTassRss(rss('Новость', text))[0]
    expect([...item.description]).toHaveLength(400)
    expect(item.description.endsWith('😀')).toBe(true)
  })

  it('reports diagnostics using description-only relevance counts', async () => {
    const xml = rss('Полиция расследует произошедшее', '<![CDATA[Мошенники разместили объявление о продаже и потребовали предоплату переводом до отправки товара.]]>')
    const result = await collectTassFraudNewsWithDiagnostics({ fetchImpl: vi.fn(async () => ({ ok: true, status: 200, text: async () => xml })) })
    expect(result).toMatchObject({ status: 200, rssEntries: 1, validRecords: 1, relevantCount: 1, afterDeduplication: 1 })
    expect(result.publications).toHaveLength(1)
  })
})
