// Tutarları kuruş olarak karşılaştır. Planı olmayan ayları aşım hesabına katma.
export function budgetSignals(records, plans) {
  const groups = new Map()
  function entry(item) {
    const name = item.category || 'Kategorisiz'
    if (!groups.has(name)) groups.set(name, new Map())
    const months = groups.get(name)
    if (!months.has(item.month)) months.set(item.month, {plan:null, spent:0})
    return months.get(item.month)
  }
  for (const p of plans) {
    const row = entry(p)
    row.plan = (row.plan ?? 0) + Math.round(p.amount * 100)
  }
  for (const r of records) {
    if (r.kind === 'Gider') entry(r).spent += Math.round(r.amount * 100)
  }
  const result = []
  for (const [name, months] of groups) {
    let plan = 0, spent = 0, missing = 0
    for (const row of months.values()) {
      if (row.plan === null) missing += row.spent
      else { plan += row.plan; spent += row.spent }
    }
    if (missing > 0) result.push({name, type:'missing', amount:missing})
    if (spent > 0 && spent * 10 >= plan * 9) {
      result.push({name, plan, spent, amount:Math.abs(spent-plan),
        type:spent>plan?'over':spent===plan?'full':'near'})
    }
  }
  const rank = {over:0,missing:1,full:2,near:3}
  return result.sort((a,b)=>rank[a.type]-rank[b.type] || b.amount-a.amount)
}
