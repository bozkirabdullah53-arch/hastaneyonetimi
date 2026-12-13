import {Cockpit} from './Cockpit'
import {EarlyWarning} from './EarlyWarning'
import {Daily} from './Daily'
import {dailySummary} from '../lib/daily'
import React,{useState} from 'react'
import {Search} from 'lucide-react'
import {useData} from './Operations'
import {model} from '../lib/planning'

const examples=['Toplantı gündemi hazırla','Geciken görevler','Bu yıl bütçe sapması','30 gün içinde biten sözleşmeler','Riskleri göster','Personel iş yükü','Onay bekleyenler','Kalite aksiyonları']
const money=n=>n.toLocaleString('tr-TR',{style:'currency',currency:'TRY'})

export default function Advisor({ops,records,budgets,year,month,navigate}){
  const [query,set]=useState('')
  const list=useData(ops.base&&ops.base+'/tasks',ops.data)
  const source=useData(ops.base&&ops.base+'/hub',ops.data)
  if(!list.data||!source.data)return list.placeholder||source.placeholder
  const links=new Map(source.data.cases.map(c=>[c.task_id,c]))
  const active=list.data.tasks.filter(t=>!['done','cancelled'].includes(t.status)).map(t=>({...links.get(t.id),...t,kind:links.get(t.id)?.kind??t.kind,stage:links.get(t.id)?.stage??t.stage}))
  const yearly=model(records,budgets,year,month+1,0)
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Istanbul'}).format(new Date())
  const end=new Date(Date.parse(today)+30*86400000).toISOString().slice(0,10)
  const q=query.trim().toLocaleLowerCase('tr-TR')
  const finance=/mali|bütçe|gider|gelir|sapma|tahmin|finans/.test(q)
  const agenda=!q||/gündem|toplantı|özet/.test(q)
  const workload=/iş yük|personel/.test(q)
  const contract=/sözleşme/.test(q)
  const risk=/risk/.test(q)
  const decision=/onay/.test(q)
  const quality=/kalite|döf|bulgu/.test(q)
  const late=/gecik|geçen/.test(q)
  const visible=active.filter(t=>agenda?t.overdue||t.stage==='review'||t.priority==='urgent':
    workload?true:contract?t.kind==='contract'&&t.due>=today&&t.due<=end:
    risk?t.kind==='risk':decision?t.stage==='review':quality?t.kind==='quality':late?t.overdue:
    [t.title,t.staff_name,t.description].join(' ').toLocaleLowerCase('tr-TR').includes(q))
  const totals=new Map()
  for(const t of visible){
    const key=t.staff_id||'none'
    const row=totals.get(key)||{name:t.staff_name||'Atanmamış',count:0,late:0}
    row.count++
    if(t.overdue)row.late++
    totals.set(key,row)
  }
  const income=records.filter(r=>r.kind==='Gelir'&&r.periodMonth?.startsWith(year+'-')&&Number(r.periodMonth.slice(5,7))<=month+1).reduce((a,r)=>a+Math.round(r.amount*100),0)/100
  return <section className="hub">
    {source.data.manager&&agenda&&<Cockpit key={year+'-'+month} active={active} staff={list.data.staff} ops={ops.data} records={records} budgets={budgets} year={year} month={month+1} today={today} navigate={navigate}/>}
    {source.data.manager&&agenda&&<Daily tasks={active} today={today} navigate={navigate}/>}
    <div className="hub-bar"><Search size={17}/><input aria-label="Yönetici sorusu" type="search" value={query} style={{flex:1}} onChange={e=>set(e.target.value)} placeholder="Konu veya görev adı yazın"/></div>
    <div className="hub-bar">{examples.map(s=><button key={s} aria-pressed={s===query} onClick={()=>set(s)}>{s}</button>)}</div>
    <p><small>Yerel, kural tabanlı özet · Soru dışarı gönderilmez. Kayıtlar değişmez. Dönem ve kapsam aşağıda gösterilir.</small></p>
    {agenda&&<h3>Yönetim toplantısı · {today}</h3>}
    {(finance||agenda)&&<>
      <h3>{year} · Ocak – {month+1}. ay</h3>
      <p>Gelir {money(income)} · Gider {money(yearly.actual)} · Denge {money(income-yearly.actual)} · Gider kaydı olan ay {yearly.months}/{month+1}</p>
      {source.data.manager?<EarlyWarning records={records} budgets={budgets} year={year} month={month+1} today={today} navigate={navigate}/>:yearly.rows.filter(r=>r.gap>0).slice(0,5).map(r=><p key={r.name}>{r.name} · {r.target?'Plan üzeri':'Plansız gider'} {money(r.gap)}</p>)}
      <div className="hub-bar"><button onClick={()=>navigate('Mali Analiz')}>Hesabı incele →</button><button onClick={()=>navigate('Gelir-Gider')}>Kaynak kayıtlar →</button></div>
    </>}
    {(!finance||agenda)&&<>
      <h3>{agenda?'Geciken, acil veya onay bekleyen':contract?'Önümüzdeki 30 günde terminli sözleşmeler':risk?'Risk kayıtları':decision?'Onay sırası':quality?'Açık DÖF':late?'Gecikenler':'Eşleşen açık işler'} · {visible.length}</h3>
      {workload&&Array.from(totals.entries()).sort((a,b)=>b[1].count-a[1].count).map(([k,v])=><p key={k}>{v.name} · {v.count} açık · {v.late} gecikti</p>)}
      {(risk&&!agenda?dailySummary(visible,today).risks:visible.sort((a,b)=>(a.due||'9999').localeCompare(b.due||'9999'))).map(t=><button className="hub-row" key={t.id} onClick={()=>navigate('Çalışma Alanı',t.id)}>
        <b>{t.title}</b><span>{t.staff_name} · {t.due||'Tarihsiz'}</span><small>{t.overdue?'Gecikti · ':''}{t.id.slice(0,8)} →</small></button>)}
      {!visible.length&&<p>Bu kapsamda açık kayıt yok. Farklı bir konu seçebilirsiniz.</p>}
    </>}
  </section>
}
