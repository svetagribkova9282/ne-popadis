import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  STATISTICS_INDEX_URL,
  createStatisticsUpdate,
  discoverLatestReport,
  extractIndicators,
  fetchLatestStatistics,
  updateStatistics,
} from './cbr-statistics.mjs'
import { decideStatisticsPr, hasSamePublishedStatistics } from './cbr-pr-policy.mjs'

// Isolated baseline fixture. Do not import the application's live JSON here:
// the scheduled workflow replaces that file with the newly fetched candidate
// before running tests, while these tests need a stable I-quarter baseline.
const snapshot = {
  schemaVersion: 1,
  source: {
    title: 'Обзор отчетности об инцидентах информационной безопасности при переводе денежных средств — Банк России',
    url: 'https://www.cbr.ru/statistics/ib/review_1q_2026/',
    period: 'I квартал 2026 года',
    publishedAt: '2026-05-14',
    fetchedAt: '2026-11-15T10:05:52.437Z',
  },
  indicators: {
    unauthorizedOperations: {
      label: 'Количество операций без добровольного согласия клиентов',
      value: 495761,
      unit: 'операций',
    },
    unauthorizedOperationsVolume: {
      label: 'Объем операций без добровольного согласия клиентов',
      value: 7397909.76,
      unit: 'тыс. руб.',
    },
  },
}

const reportLink = (quarter, year = 2026) => `/statistics/ib/review_${quarter}q_${year}/`
const indexHtml = (latest = 1) => `<html><body>
  <a href="${reportLink(1)}">I квартал</a>
  ${latest >= 2 ? `<a href="${reportLink(2)}">II квартал</a>` : ''}
  ${latest >= 3 ? `<a href="${reportLink(3)}">III квартал</a>` : ''}
  <a href="https://example.com/statistics/ib/review_4q_2026/">неофициальная копия</a>
</body><!-- ${'official-index-fixture '.repeat(60)} -->`

const reportHtml = ({ period = 'I квартал 2026', count = '495 761', volume = '7 397 909,76', date = '14 мая 2026 года' } = {}) => `<!doctype html>
<html><body><div class="news-info-line_date">${date}</div>
<h1>Обзор отчетности об инцидентах информационной безопасности при переводе денежных средств</h1>
<h2>Операции без добровольного согласия клиентов (ОБДС)</h2>
<table class="table-grid"><tr><th></th><th>Количество ОБДС, ед.</th><th>Объем ОБДС, тыс. руб.</th></tr>
<tr><td>${period}</td><td>${count}</td><td>${volume}</td></tr></table>
<!-- ${'official-report-fixture '.repeat(60)} --></body></html>`

function response(url, body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    url,
    headers: { get: (name) => name.toLowerCase() === 'content-type' ? 'text/html; charset=utf-8' : null },
    text: async () => body,
    body: { cancel: async () => {} },
  }
}

function fakeFetch({ quarter = 1, count = '495 761', volume = '7 397 909,76', date = '14 мая 2026 года', index = indexHtml(quarter) } = {}) {
  const report = quarter === 3 ? 'III квартал 2026' : quarter === 2 ? 'II квартал 2026' : 'I квартал 2026'
  return vi.fn(async (url) => url === STATISTICS_INDEX_URL
    ? response(url, index)
    : response(url, reportHtml({ period: report, count, volume, date })))
}

function makeSnapshot({
  period = snapshot.source.period,
  url = 'https://www.cbr.ru/statistics/ib/review_1q_2026/',
  count = snapshot.indicators.unauthorizedOperations.value,
  volume = snapshot.indicators.unauthorizedOperationsVolume.value,
  fetchedAt = snapshot.source.fetchedAt,
} = {}) {
  return {
    ...snapshot,
    source: { ...snapshot.source, url, period, fetchedAt },
    indicators: {
      ...snapshot.indicators,
      unauthorizedOperations: { ...snapshot.indicators.unauthorizedOperations, value: count },
      unauthorizedOperationsVolume: { ...snapshot.indicators.unauthorizedOperationsVolume, value: volume },
    },
  }
}

async function withSnapshotFiles(pendingSnapshot, candidateSnapshot, callback) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'cbr-pr-policy-'))
  const pendingPath = path.join(directory, 'pending.json')
  const candidatePath = path.join(directory, 'candidate.json')
  try {
    if (pendingSnapshot !== undefined) await writeFile(pendingPath, typeof pendingSnapshot === 'string' ? pendingSnapshot : JSON.stringify(pendingSnapshot))
    if (candidateSnapshot !== undefined) await writeFile(candidatePath, JSON.stringify(candidateSnapshot))
    return await callback({ pendingPath, candidatePath })
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

describe('CBR statistics collector', () => {
  it('finds the newest report linked from the official index only', () => {
    expect(discoverLatestReport(indexHtml(3))).toMatchObject({
      url: 'https://www.cbr.ru/statistics/ib/review_3q_2026/',
      period: 'III квартал 2026 года',
      rowPeriod: 'III квартал 2026',
    })
  })

  it('parses only the expected two indicators from the matching report row', () => {
    const report = discoverLatestReport(indexHtml(3))
    expect(extractIndicators(reportHtml({ period: 'III квартал 2026', count: '477 401', volume: '7 250 338,69' }), report))
      .toEqual({ operationCount: 477401, volumeThousandsRubles: 7250338.69 })
  })

  it('does not write or mark a change when metrics and period are unchanged', async () => {
    const writeSnapshot = vi.fn()
    const result = await updateStatistics({
      outputPath: '/test/fraud-statistics.json',
      fetchImpl: fakeFetch(),
      maxAttempts: 1,
      now: () => new Date('2026-12-05T00:00:00.000Z'),
      readSnapshot: vi.fn().mockResolvedValue(snapshot),
      writeSnapshot,
    })
    expect(result.changed).toBe(false)
    expect(result.data).toBe(snapshot)
    expect(writeSnapshot).not.toHaveBeenCalled()
  })

  it('detects changed indicators in the same period', async () => {
    const candidate = await fetchLatestStatistics({ fetchImpl: fakeFetch({ count: '495 762' }), maxAttempts: 1 })
    const result = createStatisticsUpdate(snapshot, candidate, '2026-12-05T00:00:00.000Z')
    expect(result.changed).toBe(true)
    expect(result.data.indicators.unauthorizedOperations.value).toBe(495762)
    expect(result.data.source.period).toBe(snapshot.source.period)
  })

  it('detects a new reporting period even when indicator values match', async () => {
    const candidate = await fetchLatestStatistics({ fetchImpl: fakeFetch({ quarter: 3, count: '495 761', volume: '7 397 909,76' }), maxAttempts: 1 })
    const result = createStatisticsUpdate(snapshot, candidate, '2026-12-05T00:00:00.000Z')
    expect(result.changed).toBe(true)
    expect(result.data.source.period).toBe('III квартал 2026 года')
  })

  it('ignores a publication/check date change when metrics and period are unchanged', async () => {
    const candidate = await fetchLatestStatistics({ fetchImpl: fakeFetch({ date: '15 мая 2026 года' }), maxAttempts: 1 })
    const result = createStatisticsUpdate(snapshot, candidate, '2026-12-05T00:00:00.000Z')
    expect(result.changed).toBe(false)
    expect(result.data.source.fetchedAt).toBe(snapshot.source.fetchedAt)
  })

  it('rejects malformed numbers and does not proceed with guessed values', async () => {
    const fetchImpl = fakeFetch({ count: 'около 500 тысяч' })
    await expect(fetchLatestStatistics({ fetchImpl, maxAttempts: 1 })).rejects.toThrow('Не удалось разобрать число')
  })

  it('fails closed when the official source is unavailable', async () => {
    const writeSnapshot = vi.fn()
    const fetchImpl = vi.fn().mockRejectedValue(new TypeError('fetch failed'))
    await expect(updateStatistics({
      outputPath: '/test/fraud-statistics.json',
      fetchImpl,
      maxAttempts: 1,
      readSnapshot: vi.fn().mockResolvedValue(snapshot),
      writeSnapshot,
    })).rejects.toThrow('Не удалось получить официальный отчет')
    expect(writeSnapshot).not.toHaveBeenCalled()
  })

  it('does nothing when main and an open PR already contain the current statistics', async () => {
    const same = makeSnapshot()
    await withSnapshotFiles(same, same, async ({ pendingPath, candidatePath }) => {
      await expect(decideStatisticsPr({
        mainChanged: false,
        openPullRequestUrl: 'https://github.com/example/repo/pull/42',
        candidatePath,
        pendingSnapshotPath: pendingPath,
      })).resolves.toBe('skip')
    })
    await expect(decideStatisticsPr({ mainChanged: false, openPullRequestUrl: '' })).resolves.toBe('none')
  })

  it('creates a PR when new statistics exist and no PR is open', async () => {
    await expect(decideStatisticsPr({ mainChanged: true, openPullRequestUrl: '' })).resolves.toBe('create')
  })

  it('skips a repeated run when the open PR already contains the same statistics', async () => {
    const proposed = makeSnapshot({ period: 'II квартал 2026 года', url: 'https://www.cbr.ru/statistics/ib/review_2q_2026/', count: 458655, volume: 7350722.68 })
    await withSnapshotFiles(proposed, proposed, async ({ pendingPath, candidatePath }) => {
      await expect(decideStatisticsPr({
        mainChanged: true,
        openPullRequestUrl: 'https://github.com/example/repo/pull/42',
        candidatePath,
        pendingSnapshotPath: pendingPath,
      })).resolves.toBe('skip')
    })
  })

  it('ignores a fetchedAt-only difference when comparing an open PR', async () => {
    const pending = makeSnapshot({ fetchedAt: '2026-12-01T10:00:00.000Z' })
    const candidate = makeSnapshot({ fetchedAt: '2026-12-05T10:00:00.000Z' })
    expect(hasSamePublishedStatistics(pending, candidate)).toBe(true)
    await withSnapshotFiles(pending, candidate, async ({ pendingPath, candidatePath }) => {
      await expect(decideStatisticsPr({
        mainChanged: true,
        openPullRequestUrl: 'https://github.com/example/repo/pull/42',
        candidatePath,
        pendingSnapshotPath: pendingPath,
      })).resolves.toBe('skip')
    })
  })

  it('updates the existing PR when a newer reporting period appears', async () => {
    const pending = makeSnapshot({ period: 'II квартал 2026 года', url: 'https://www.cbr.ru/statistics/ib/review_2q_2026/', count: 458655, volume: 7350722.68 })
    const candidate = makeSnapshot({ period: 'III квартал 2026 года', url: 'https://www.cbr.ru/statistics/ib/review_3q_2026/', count: 477401, volume: 7250338.69 })
    await withSnapshotFiles(pending, candidate, async ({ pendingPath, candidatePath }) => {
      await expect(decideStatisticsPr({
        mainChanged: true,
        openPullRequestUrl: 'https://github.com/example/repo/pull/42',
        candidatePath,
        pendingSnapshotPath: pendingPath,
      })).resolves.toBe('update')
    })
  })

  it('fails safely when the open PR branch snapshot is unavailable', async () => {
    await withSnapshotFiles(undefined, makeSnapshot(), async ({ pendingPath, candidatePath }) => {
      await expect(decideStatisticsPr({
        mainChanged: true,
        openPullRequestUrl: 'https://github.com/example/repo/pull/42',
        candidatePath,
        pendingSnapshotPath: pendingPath,
      })).rejects.toThrow('Не удалось получить JSON из ветки открытого PR')
    })
  })

  it('fails safely when the open PR branch snapshot is malformed or structurally invalid', async () => {
    const candidate = makeSnapshot()
    await withSnapshotFiles('{broken-json', candidate, async ({ pendingPath, candidatePath }) => {
      await expect(decideStatisticsPr({
        mainChanged: true,
        openPullRequestUrl: 'https://github.com/example/repo/pull/42',
        candidatePath,
        pendingSnapshotPath: pendingPath,
      })).rejects.toThrow('JSON статистики в ветке открытого PR поврежден')
    })

    const invalid = { ...candidate, indicators: null }
    await withSnapshotFiles(invalid, candidate, async ({ pendingPath, candidatePath }) => {
      await expect(decideStatisticsPr({
        mainChanged: true,
        openPullRequestUrl: 'https://github.com/example/repo/pull/42',
        candidatePath,
        pendingSnapshotPath: pendingPath,
      })).rejects.toThrow('имеет неверную структуру')
    })
  })

  it('does not treat fetchedAt-only changes as a main data update', () => {
    const candidate = {
      source: { title: snapshot.source.title, url: snapshot.source.url, period: snapshot.source.period, publishedAt: snapshot.source.publishedAt },
      indicators: {
        operationCount: snapshot.indicators.unauthorizedOperations.value,
        volumeThousandsRubles: snapshot.indicators.unauthorizedOperationsVolume.value,
      },
    }
    const result = createStatisticsUpdate(snapshot, candidate, '2026-12-05T10:00:00.000Z')
    expect(result.changed).toBe(false)
    expect(result.candidateSnapshot.source.fetchedAt).toBe('2026-12-05T10:00:00.000Z')
  })

  it('leaves the tracked main snapshot untouched while exposing a temporary comparison candidate', async () => {
    const result = await updateStatistics({
      outputPath: '/test/fraud-statistics.json',
      fetchImpl: fakeFetch(),
      maxAttempts: 1,
      now: () => new Date('2026-12-05T00:00:00.000Z'),
      readSnapshot: vi.fn().mockResolvedValue(snapshot),
      writeSnapshot: vi.fn(),
    })
    expect(result.changed).toBe(false)
    expect(result.data).toBe(snapshot)
    expect(result.candidateSnapshot.source.fetchedAt).toBe('2026-12-05T00:00:00.000Z')
  })
})
