import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { validateStatisticsSnapshot } from './cbr-statistics.mjs'

export function hasSamePublishedStatistics(left, right) {
  validateStatisticsSnapshot(left)
  validateStatisticsSnapshot(right)
  return left.source.period === right.source.period
    && left.indicators.unauthorizedOperations.value === right.indicators.unauthorizedOperations.value
    && left.indicators.unauthorizedOperationsVolume.value === right.indicators.unauthorizedOperationsVolume.value
}

export async function readPendingPrSnapshot(filePath) {
  let raw
  try {
    raw = await readFile(filePath, 'utf8')
  } catch (error) {
    throw new Error(`Не удалось получить JSON из ветки открытого PR (${error.code || error.message}); ветка не изменена.`)
  }

  let snapshot
  try {
    snapshot = JSON.parse(raw)
  } catch {
    throw new Error('JSON статистики в ветке открытого PR поврежден; ветка не изменена.')
  }

  try {
    return validateStatisticsSnapshot(snapshot)
  } catch (error) {
    throw new Error(`JSON статистики в ветке открытого PR имеет неверную структуру (${error.message}); ветка не изменена.`)
  }
}

export async function decideStatisticsPr({ mainChanged, openPullRequestUrl, candidatePath, pendingSnapshotPath }) {
  if (!openPullRequestUrl) return mainChanged ? 'create' : 'none'

  const pendingSnapshot = await readPendingPrSnapshot(pendingSnapshotPath)
  const candidateSnapshot = await readPendingPrSnapshot(candidatePath)
  if (hasSamePublishedStatistics(pendingSnapshot, candidateSnapshot)) return 'skip'
  if (!mainChanged) {
    throw new Error('Ветка открытого PR содержит другие показатели, но официальный снимок совпадает с main. Автоматически менять или закрывать этот PR небезопасно; требуется ручная проверка.')
  }
  return 'update'
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mainChanged, openPullRequestUrl = '', candidatePath, pendingSnapshotPath = ''] = process.argv.slice(2)
  decideStatisticsPr({
    mainChanged: mainChanged === 'true',
    openPullRequestUrl,
    candidatePath,
    pendingSnapshotPath,
  }).then((decision) => console.log(decision)).catch((error) => {
    console.error(`Не удалось определить действие для PR статистики: ${error.message}`)
    process.exitCode = 1
  })
}
