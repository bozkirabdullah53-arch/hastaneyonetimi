import {budgetSignals} from './budget-signals.js'

export function warnings(records,budgets,year,month,today){
  const current=Number(today.slice(0,4))
  const ceiling=year<current?12:year>current?0:Number(today.slice(5,7))
  const through=Math.min(month,ceiling)
  const elapsed=year==current?Math.min(through,ceiling-1):through
  const normalize=items=>items.filter(r=>r.periodMonth?.startsWith(year+'-'))
    .map(r=>({...r,month:Number(r.periodMonth.slice(5,7))})).filter(r=>r.month>=1&&r.month<=12)
  const expenses=normalize(records).filter(r=>r.kind==='Gider'&&r.month<=through)
  const plans=normalize(budgets)
  const sum=items=>items.reduce((s,r)=>s+Math.round(r.amount*100),0)
  const past=expenses.filter(r=>r.month<=elapsed)
  const count=items=>new Set(items.map(r=>r.month)).size
  const annual=sum(plans)
  const actual=sum(expenses)
  const planMonths=count(plans)
  const missing=elapsed-count(past)
  const signals=budgetSignals(expenses,plans.filter(r=>r.month<=through))
  const reason=!through?'Bu dönem henüz başlamadı.':
    elapsed===12?'Yıl sona erdi. Kayıtlı giderler gösteriliyor.':
    elapsed<3?'Tahmin için en az üç ayın bitmesi gerekiyor.':
    missing?missing+' ayda gider kaydı eksik. Önce kayıtları kontrol edin.':
    planMonths<12?'Yıllık karşılaştırma için '+(12-planMonths)+' ayın bütçe planı eksik.':''
  const average=elapsed?sum(past)/elapsed:0
  // In the ongoing month, recorded spend is a lower bound.
  const projection=reason?null:Math.round(sum(past)+average*(12-through)+
    (through>elapsed?Math.max(average,actual-sum(past)):0))
  return {through,elapsed,actual,annual,projection,reason,signals,planMonths,missing,
    average:Math.round(average),draft:expenses.some(r=>r.status==='draft')}
}
