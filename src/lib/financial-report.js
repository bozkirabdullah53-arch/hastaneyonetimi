// Keep sums in integer kuruş until formatting. A missing plan has no variance.
export function financialReport(records,budgets=[]){
  const categories=new Map()
  function row(name){
    if(!categories.has(name))categories.set(name,{name,spent:0,planned:0})
    return categories.get(name)
  }
  let income=0,expense=0,plan=0
  for(const b of budgets){
    const cents=Math.round(Number(b.amount)*100)
    plan+=cents
    row(b.category).planned+=cents
  }
  for(const r of records){
    const cents=Math.round(Number(r.amount)*100)
    if(r.kind==='Gelir')income+=cents
    if(r.kind==='Gider'){expense+=cents;row(r.category).spent+=cents}
  }
  const rows=Array.from(categories.values(),({name,spent,planned})=>({
    name,spent:spent/100,planned:planned/100,
    variance:planned>0?(spent-planned)/100:null,
    pct:planned>0?Math.round(spent*1000/planned)/10:null
  })).sort((a,b)=>b.spent-a.spent)
  return {income:income/100,expense:expense/100,balance:(income-expense)/100,
    budgetTotal:plan/100,variance:plan>0?(expense-plan)/100:null,rows}
}

export function budgetSheet(rows,key){
  return rows.map(r=>({
    [key]:r.name,'Planlanan Bütçe (TL)':r.planned||'Girilmedi',
    'Gerçekleşen Gider (TL)':r.spent,'Sapma (TL)':r.variance??'Hesaplanamaz',
    'Gerçekleşme (%)':r.pct??'Hesaplanamaz'
  }))
}
export function budgetPrint(rows){
  const tl=n=>'₺ '+n.toLocaleString('tr-TR')
  return rows.map(r=>[r.name,r.planned?tl(r.planned):'Girilmedi',tl(r.spent),
    r.variance===null?'Hesaplanamaz':tl(r.variance),r.pct===null?'Hesaplanamaz':'%'+r.pct.toLocaleString('tr-TR')])
}
