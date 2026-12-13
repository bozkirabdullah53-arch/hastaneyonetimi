import React, {useState} from 'react'
import {ArrowUpRight} from 'lucide-react'
import {budgetSignals} from '../lib/budget-signals'
import './decisions.css'

const money = cents => (cents/100).toLocaleString('tr-TR',{style:'currency',currency:'TRY'})
const labels = {over:'Aşım', near:'Kalan', missing:'Plansız gider', full:'Limit doldu'}

export function Decisions({records, plans, period, navigate, findings, overdue}) {
  const [all, setAll] = useState(false)
  const rows = budgetSignals(records, plans)
  const balance = records.reduce((sum,r)=>sum+(r.kind==='Gelir'?1:-1)*Math.round(r.amount*100),0)
  const expenses = records.some(r=>r.kind==='Gider')
  const income = records.some(r=>r.kind==='Gelir')
  const total = plans.reduce((sum,b)=>sum+Math.round(b.amount*100),0)
  const spent = records.reduce((sum,r)=>sum+(r.kind==='Gider'?Math.round(r.amount*100):0),0)
  return <section className="panel decisions">
    <p className="eyebrow">KARAR DESTEĞİ · {period}</p>
    <h2>Öncelikli konular</h2>
    {(!expenses || !income || balance<0) && <button onClick={()=>navigate('Gelir-Gider')}>
      {!records.length?'Dönemde mali kayıt yok':!income?'Gelir kaydı yok · Dengeyi doğrulayın':!expenses?'Gider kaydı yok · Dengeyi doğrulayın':'Gider fazlası · '+money(-balance)}
      <ArrowUpRight size={16}/></button>}
    {total>0 && spent>total && <button onClick={()=>navigate('Bütçe')}>Dönem bütçesi {money(spent-total)} aşıldı <ArrowUpRight size={16}/></button>}
    {findings>0 && <button onClick={()=>navigate('Denetim ve Kalite')}>{findings} açık denetim bulgusu <ArrowUpRight size={16}/></button>}
    {overdue>0 && <button onClick={()=>navigate('Görev Merkezi','late')}>{overdue} geciken görev <ArrowUpRight size={16}/></button>}
    <div className="signal-label">Kategori bazında bütçe takibi</div>
    {!expenses ? <p>Karşılaştırma için gider kaydı gerekli.</p> : !rows.length ?
      <p>Hiçbir kategori %90 sınırına ulaşmadı.</p> :
      <><p>Planı olan aylar birlikte hesaplanır. Planı eksik ayların giderleri ayrı gösterilir.</p>
      {(all?rows:rows.slice(0,3)).map(row=>
        <button className={'signal '+row.type} key={row.type+row.name} onClick={()=>navigate('Bütçe')}>
          <b>{row.name}</b><span>{labels[row.type]}{row.type!=='full'?' · '+money(row.amount):''}</span>
          {row.type!=='missing'&&<>
            <i aria-hidden="true"><em style={{width:Math.min(100,100*row.spent/(row.plan||1))+'%'}}/></i>
            <small>Gider {money(row.spent)} · Plan {money(row.plan)}</small>
          </>}
        </button>)}
      {rows.length>3&&<button onClick={()=>setAll(!all)} aria-expanded={all}>{all?'Daha az göster':'Tüm uyarıları göster ('+rows.length+')'}</button>}</>}
  </section>
}
