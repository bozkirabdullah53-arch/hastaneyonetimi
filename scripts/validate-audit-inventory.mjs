import { readFile } from 'node:fs/promises'

const data = JSON.parse(await readFile(new URL('../src/audit-questions.json', import.meta.url), 'utf8'))
const expected = {
  'destek-kalite': 33,
  'idari-mali-isler': 147,
  'saglik-bakim': 66,
  'excel-income': 35,
  'excel-expense': 30,
}
const errors = []
const sourceCounts = Object.fromEntries(data.sources.map(source => [
  source.id,
  data.questions.filter(question => question.sourceId === source.id).length,
]))

if (data.questions.length !== 311) errors.push(`Expected 311 questions, found ${data.questions.length}`)
if (data.criteria.length !== 65) errors.push(`Expected 65 criteria, found ${data.criteria.length}`)

for (const [sourceId, count] of Object.entries(expected)) {
  if (sourceCounts[sourceId] !== count) errors.push(`${sourceId}: expected ${count}, found ${sourceCounts[sourceId] ?? 0}`)
}

const questionIds = new Set()
for (const question of data.questions) {
  if (questionIds.has(question.id)) errors.push(`Duplicate question ID: ${question.id}`)
  questionIds.add(question.id)
  if (!question.text?.trim()) errors.push(`Empty question text: ${question.id}`)
  if (!data.sources.some(source => source.id === question.sourceId)) errors.push(`Unknown source: ${question.id}`)
  if (!data.criteria.some(criterion => criterion.id === question.criterionId && criterion.sourceId === question.sourceId)) errors.push(`Missing criterion link: ${question.id}`)
  if (question.sourceId.startsWith('excel-') && !Number.isInteger(question.row)) errors.push(`Excel question missing source row: ${question.id}`)
  if (!question.sourceId.startsWith('excel-') && !Number.isInteger(question.page)) errors.push(`PDF question missing page: ${question.id}`)
}

for (const criterion of data.criteria) {
  const linked = criterion.questionIds.map(id => data.questions.find(question => question.id === id))
  if (linked.some(question => !question || question.criterionId !== criterion.id)) errors.push(`Invalid question links: ${criterion.id}`)
  if (linked.some(question => question?.sourceId !== criterion.sourceId)) errors.push(`Cross-source criterion link: ${criterion.id}`)
}

if (errors.length) {
  console.error(errors.join('\n'))
  process.exit(1)
}

console.log(`Audit inventory valid: ${data.questions.length} questions, ${data.criteria.length} criteria.`)
