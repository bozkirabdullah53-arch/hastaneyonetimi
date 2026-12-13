import React,{useState} from 'react'
import {Wallet,Users,ShieldCheck,ListChecks,TriangleAlert} from 'lucide-react'
import {dailySummary} from '../lib/daily'
import {warnings} from '../lib/early-warning'
import './cockpit.css'

const cash=n=>(n/100).toLocaleString('tr-TR',{style:'currency',currency:'TRY'})
const months=['Oca','Şub','Mar','Nis','May','Haz','Tem','Ağu','Eyl','Eki','Kas','Ara']
export function Cockpit({active,staff,ops,records,budgets,year,month,today,navigate}){
  const [view,show]=useState(0)
  const [pick,choose]=useState(null)
  const {late,risks,urgent}=dailySummary(active,today)
  const w=warnings(records,budgets,year,month,today)
  const series=months.slice(0,w.through).map(name=>({name,plan:0,spent:0,hasPlan:false,hasSpend:false}))
  for(const [rows,key] of [[records,'spent'],[budgets,'plan']]){
    for(const r of rows){
      if(!r.periodMonth?.startsWith(year+'-')||key==='spent'&&r.kind!=='Gider')continue
      const point=series[Number(r.periodMonth.slice(5,7))-1]
      if(point){point[key]+=Math.round(r.amount*100);point[key==='spent'?'hasSpend':'hasPlan']=true}
    }
  }
  const load=new Map(staff.map(s=>[s.id,0]))
  for(const t of active)if(load.has(t.staff_id))load.set(t.staff_id,load.get(t.staff_id)+1)
  const counts=[...load.values()]
  const busy=counts.filter(n=>n>0).length
  const finding=ops?.findings
  const cards=[
    ['Finans',Wallet,w.through&&series.some(s=>s.hasSpend)?cash(w.actual):'—','Kayıtlı gider','Aylık gider ve plan','Mali Analiz',
      series.map(s=>[s.name,s.hasSpend?s.spent:null,'Gider '+(s.hasSpend?cash(s.spent):'kaydı yok')+' · Plan '+(s.hasPlan?cash(s.plan):'yok'),s.hasPlan?s.plan:null])],
    ['Personel',Users,staff.length,busy+' kişide açık iş','Kişi başına açık görev','Personel',
      [['Görevi yok',staff.length-busy],['1–3 görev',counts.filter(n=>n>0&&n<=3).length],['4+ görev',counts.filter(n=>n>=4).length]].map(([k,n])=>[k,n,n+' personel · Atanmamış işler hariç'])],
    ['Kalite',ShieldCheck,finding??'—','Açık bulgu','Kalite takibi','Denetim ve Kalite',
      [['Açık bulgu',finding,'Denetimlerdeki açık bulgular'],['Aksiyon',ops?.actions,'Açık kalite aksiyonları']].map(([k,n,d])=>[k,n,n==null?'Veri alınamadı':d+' · '+n])],
    ['Görevler',ListChecks,active.length,late.length+' geciken','Açık görevler','Görev Merkezi',
      [['Geciken',late.length],['Süresi geçmedi',active.filter(t=>!t.overdue&&t.due).length],['Tarihsiz',active.filter(t=>!t.due).length]].map(([k,n])=>[k,n,n+' açık görev'])],
    ['Riskler',TriangleAlert,risks.length,urgent.length+' acil','Risk puanı dağılımı','Çalışma Alanı',
      [['15–25',urgent.length],['1–14',risks.filter(t=>t.score&&t.score<15).length],['Puan eksik',risks.filter(t=>t.score===null).length]].map(([k,n])=>[k,n,n+' açık risk · Olasılık × etki'])]
  ]
  const [,,, ,heading,page,rows]=cards[view]
  const ceiling=Math.max(1,...rows.flatMap(r=>[r[1]??0,r[3]??0]))
  const selected=rows[pick]??rows[view===0?rows.length-1:0]
  return <section className="cockpit" aria-label="Üst Yönetim Kokpiti">
    <header><h2>Üst Yönetim Kokpiti</h2><span>Finans · {year} {w.through?'Oca – '+months[w.through-1]:'başlamadı'} · Operasyonlar · {today.split('-').reverse().join('.')}</span></header>
    <div className="ck-cards">{cards.map(([title,Icon,value,hint],i)=>
      <button key={title} aria-pressed={view===i} onClick={()=>{show(i);choose(null)}}>
        <Icon size={17}/> {title}<strong>{value}</strong><span>{hint}</span>
      </button>)}</div>
    <div className="ck-chart">
      <header><b>{heading}</b><button className="text-btn" onClick={()=>navigate(page)}>{page} →</button></header>
      {!view&&<div className="ck-key">● Gider　<span>● Plan</span>{w.draft?' · Taslaklar dahil':''}</div>}
      <div className="ck-bars">{rows.map(([name,n,detail,plan],i)=>
        <button key={name} aria-label={name+' · '+detail} aria-pressed={rows[i]===selected} onClick={()=>choose(i)}>
          <span>{name}</span>
          <span className="ck-track"><i style={{width:100*(n??0)/ceiling+'%'}}/>
            {!view&&<i style={{width:100*(plan??0)/ceiling+'%'}}/>}</span>
          <b>{n==null?'—':view?n:cash(n)}</b>
        </button>)}</div>
      <output aria-live="polite">{selected?selected[0]+' · '+selected[2]:'Seçili yılda geçmiş dönem yok.'}</output>
    </div>
  </section>
}
