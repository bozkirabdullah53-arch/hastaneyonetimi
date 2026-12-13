export function dailySummary(tasks,today){
  const active=tasks.filter(t=>!['cancelled','done'].includes(t.status))
  const valid=n=>Number.isInteger(n)&&n>=1&&n<=5
  const risks=active.filter(t=>t.kind==='risk').map(t=>{
    const {probability:p,impact:i}=t.details||{}
    return {...t,score:valid(p)&&valid(i)?p*i:null}
  }).sort((a,b)=>(b.score??0)-(a.score??0)||Number(!!b.overdue)-Number(!!a.overdue)||
    (a.due||'9999').localeCompare(b.due||'9999')||a.id.localeCompare(b.id))
  const late=active.filter(t=>t.overdue)
  const due=active.filter(t=>t.due===today)
  const review=active.filter(t=>t.stage==='review')
  const urgent=risks.filter(t=>t.score>=15)
  return {risks,late,due,review,urgent}
}
