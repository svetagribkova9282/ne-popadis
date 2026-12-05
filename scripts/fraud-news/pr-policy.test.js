import { describe, expect, it } from 'vitest'
import { decideFraudNewsUpdate, hasSameCandidateCatalog } from './pr-policy.mjs'

const candidate = (id, overrides = {}) => ({
  id,
  source: 'Банк России',
  title: `Публикация ${id}`,
  publishedAt: '2026-12-01T00:00:00.000Z',
  url: `https://www.cbr.ru/news/${id}/`,
  categoryHint: null,
  matchedScenarioIds: [],
  similarScenarios: [],
  matchedSignals: [],
  status: 'needs_review',
  ...overrides,
})
const catalog = (...candidates) => ({ schemaVersion: 1, candidates })
const diagnostics = (overrides = {}) => ({
  sources: {
    'ТАСС': { ok: true, found: 100 },
    'Банк России': { ok: true, found: 3 },
    'МВД Медиа': { ok: true, found: 21 },
  },
  newCandidates: 0,
  duplicates: 4,
  skipped: 0,
  ...overrides,
})

describe('fraud news PR policy', () => {
  it('does not request a PR when the catalog is unchanged', () => {
    const same = catalog(candidate('one'))
    expect(decideFraudNewsUpdate({ mainCatalog: same, candidateCatalog: same, diagnostics: diagnostics() }))
      .toMatchObject({ action: 'none', reason: 'Каталог не изменился относительно main; PR и коммит не нужны.' })
  })

  it('requests a PR for a substantive candidate addition', () => {
    const main = catalog(candidate('one'))
    const proposed = catalog(candidate('one'), candidate('two'))
    expect(decideFraudNewsUpdate({ mainCatalog: main, candidateCatalog: proposed, diagnostics: diagnostics() }))
      .toMatchObject({ action: 'create', newCandidates: 1, changedRecords: 1 })
  })

  it('compares a repeated run with the open PR branch and does not create another commit', () => {
    const main = catalog(candidate('main'))
    const pending = catalog(candidate('main'), candidate('reviewed', { status: 'accepted', reviewNote: 'Проверено вручную.' }))
    const repeated = catalog(candidate('reviewed', { status: 'accepted', reviewNote: 'Проверено вручную.' }), candidate('main'))
    expect(decideFraudNewsUpdate({ mainCatalog: main, candidateCatalog: repeated, pendingCatalog: pending, diagnostics: diagnostics() }))
      .toMatchObject({ action: 'none', newCandidates: 0, changedRecords: 0 })
  })

  it('updates the same open PR when its candidate catalog receives a real change', () => {
    const main = catalog(candidate('one'))
    const pending = catalog(candidate('one'), candidate('two'))
    const proposed = catalog(candidate('one'), candidate('two'), candidate('three'))
    expect(decideFraudNewsUpdate({ mainCatalog: main, candidateCatalog: proposed, pendingCatalog: pending, diagnostics: diagnostics() }))
      .toMatchObject({ action: 'update', newCandidates: 1, changedRecords: 1 })
  })

  it('does not create or update a PR when all three sources are unavailable', () => {
    const unavailable = diagnostics({ sources: {
      'ТАСС': { ok: false, found: 0, error: 'offline' },
      'Банк России': { ok: false, found: 0, error: 'offline' },
      'МВД Медиа': { ok: false, found: 0, error: 'offline' },
    } })
    expect(decideFraudNewsUpdate({ mainCatalog: catalog(), candidateCatalog: catalog(candidate('unexpected')), diagnostics: unavailable }))
      .toMatchObject({ action: 'none', reason: 'Все три источника недоступны; каталог и PR оставлены без изменений.', successfulSources: [] })
  })

  it('rejects a damaged pending catalog rather than overwriting the open PR branch', () => {
    expect(() => decideFraudNewsUpdate({
      mainCatalog: catalog(),
      candidateCatalog: catalog(candidate('one')),
      pendingCatalog: { schemaVersion: 1, candidates: [{ ...candidate('bad'), status: 'unknown' }] },
      diagnostics: diagnostics(),
    })).toThrow('недопустимый статус ручной проверки')
  })

  it('refuses to remove historical candidates from main or the open PR', () => {
    expect(() => decideFraudNewsUpdate({
      mainCatalog: catalog(candidate('keep')),
      candidateCatalog: catalog(),
      diagnostics: diagnostics(),
    })).toThrow('автоматическое удаление запрещено')
  })

  it('ignores object key order and catalog array order when comparing contents', () => {
    const left = catalog(candidate('one'), candidate('two'))
    const right = { candidates: [candidate('two'), candidate('one')], schemaVersion: 1 }
    expect(hasSameCandidateCatalog(left, right)).toBe(true)
  })
})
