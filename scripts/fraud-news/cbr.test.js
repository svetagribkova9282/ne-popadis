import { readFile } from 'node:fs/promises'
import { describe, expect, it, vi } from 'vitest'
import { collectCbrFraudPublications, collectCbrFraudPublicationsWithDiagnostics, fetchCbrIndex, parseCbrIndex } from './cbr.mjs'
const fixture = await readFile(new URL('./fixtures/cbr-index.html', import.meta.url), 'utf8')
const response = (html, status = 200) => ({ ok: status === 200, status, text: async () => html })

describe('CBR fraud index collector', () => {
  it('parses official titles, dates and canonical URLs and reports partial index', async () => {
    const result = await collectCbrFraudPublicationsWithDiagnostics({ fetchImpl: vi.fn(async () => response(fixture)) })
    expect(result).toMatchObject({ status: 200, found: 2, valid: 2, selected: 2, partialIndex: true })
    expect(result.publications[0]).toMatchObject({ source: 'Банк России', publishedAt: '2026-09-28T00:00:00.000Z', url: 'https://www.cbr.ru/information_security/pmp/typical_fraudulent_schemes/call-back/' })
  })
  it('decodes common Russian typographic HTML entities in titles', () => {
    const html = fixture.replace('Просят перезвонить «госслужащие» — тревожный сигнал', 'Просят перезвонить &laquo;госслужащие&raquo; &ndash; тревожный сигнал')
    expect(parseCbrIndex(html)[0].title).toBe('Просят перезвонить «госслужащие» – тревожный сигнал')
  })
  it('rejects missing dates, empty index, wrong domain and changed structure', () => {
    expect(() => parseCbrIndex('<html><h2>Мошеннические схемы</h2><a href="/information_security/pmp/typical_fraudulent_schemes/x">x</a></html>')).toThrow(/дата/)
    expect(() => parseCbrIndex('<html><h2>Мошеннические схемы</h2></html>')).toThrow(/ссылки/)
    expect(() => parseCbrIndex('<html>ошибка</html>')).toThrow(/структура/)
    expect(() => parseCbrIndex(fixture.replace('https://www.cbr.ru/information_security', 'https://evil.example/information_security'))).toThrow(/официальный индекс/)
  })
  it('deduplicates duplicate official URLs', () => {
    const items = parseCbrIndex(fixture)
    expect([...items, items[0]]).toHaveLength(3)
    expect(new Set(items.map((item) => item.url)).size).toBe(2)
  })
  it('handles empty result only when no scheme links are present and validates HTTP errors', async () => {
    await expect(fetchCbrIndex({ fetchImpl: vi.fn(async () => response('', 503)) })).rejects.toThrow('HTTP 503')
    await expect(collectCbrFraudPublications({ fetchImpl: vi.fn(async () => response(fixture.replace(/<div class="item">[\s\S]*?<\/div>/g, ''))) })).rejects.toThrow(/ссылки/)
  })
})
