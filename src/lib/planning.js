export function model(records,budgets,year,through,delta){
 const sums=(list)=>list.reduce((s,r)=>s+Math.round(r.amount*100),0)/100
 const inYear=r=>r.periodMonth?.startsWith(year+'-')
 const month=r=>Number(r.periodMonth.slice(5,7))
 const expenses=records.filter(r=>inYear(r)&&r.kind==='Gider'&&month(r)<=through)
 const plan=budgets.filter(inYear)
 const months=new Set(expenses.map(month)).size
 const actual=sums(expenses)
 const annual=sums(plan)
 const forecast=months===through?actual+(actual/through)*(12-through)*(1+delta/100):null
 const categories=[...new Set([...expenses,...plan].map(r=>r.category))]
 const rows=categories.map(name=>{
   const used=sums(expenses.filter(r=>r.category===name))
   const target=sums(plan.filter(r=>month(r)<=through&&r.category===name))
   return {name,used,target,gap:used-target}
 }).sort((a,b)=>b.gap-a.gap)
 return {actual,annual,forecast,months,rows}
}
