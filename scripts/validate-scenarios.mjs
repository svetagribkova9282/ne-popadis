import scenarios from '../src/data/scenarios.json' with { type: 'json' }
import { validateScenarioBank } from '../src/data/scenario-bank-validator.js'

const errors = validateScenarioBank(scenarios)
if (errors.length > 0) {
  console.error(`Проверка банка сценариев: найдено проблем — ${errors.length}.`)
  for (const error of errors) {
    console.error(`- [${error.scenarioId}] ${error.field}: ${error.message}`)
  }
  process.exitCode = 1
} else {
  console.log('Проверка банка сценариев пройдена: 20 сценариев, по 4 в каждой категории; структура и игровая обработка корректны.')
}
