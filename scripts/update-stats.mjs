import { pathToFileURL } from 'node:url'
import { writeFile } from 'node:fs/promises'
import { DEFAULT_OUTPUT_PATH, updateStatistics, writeGithubOutput } from './cbr-statistics.mjs'

export async function main() {
  const result = await updateStatistics({ outputPath: DEFAULT_OUTPUT_PATH })
  if (process.env.CBR_CANDIDATE_PATH) {
    await writeFile(process.env.CBR_CANDIDATE_PATH, `${JSON.stringify(result.candidateSnapshot, null, 2)}\n`, { flag: 'wx' })
  }
  await writeGithubOutput(result)
  if (!result.changed) {
    console.log(`Статистика Банка России без изменений (${result.data.source.period}); JSON оставлен без записи.`)
    return
  }

  console.log(`Подготовлено обновление статистики Банка России: ${result.data.source.period}`)
  console.log(`Операции без добровольного согласия: ${result.data.indicators.unauthorizedOperations.value.toLocaleString('ru-RU')}`)
  console.log(`Объем: ${result.data.indicators.unauthorizedOperationsVolume.value.toLocaleString('ru-RU')} тыс. руб.`)
  console.log(`Источник: ${result.data.source.url}`)
  console.log(`Получено: ${result.data.source.fetchedAt}`)
  console.log('Измененный JSON предназначен для ручной проверки в pull request; main не изменяется.')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`Не удалось обновить статистику: ${error.message}`)
    process.exitCode = 1
  })
}
