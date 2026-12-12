export function questionsForRun(questions, run) {
  return questions.filter(q => !run?.source_id || run.source_id === 'all' || q.sourceId === run.source_id)
}

export function auditSummary(answers, questions) {
  const relevant = questions.map(q => ({ question: q, value: answers[q.id] })).filter(x => x.value?.answer)
  const compliance = relevant.filter(x => x.question.answerMeaning !== 'finding-status')
  const yes = compliance.filter(x => x.value.answer === 'Evet').length
  const no = compliance.filter(x => x.value.answer === 'Hayır').length
  return {
    answered: relevant.length, total: questions.length, yes, no,
    ud: relevant.filter(x => x.value.answer === 'UD').length,
    score: yes + no ? yes / (yes + no) * 100 : null,
  }
}
