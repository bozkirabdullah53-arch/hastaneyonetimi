import React,{useState} from 'react'
import {dailySummary} from '../lib/daily'
import './daily.css'

export function Daily({tasks,today,navigate}){
  const [view,select]=useState('risks')
  const [all,expand]=useState(false)
  const groups=dailySummary(tasks,today)
  const tabs={risks:'Açık risk',urgent:'Acil risk',late:'Geciken',due:'Bugün bitiyor',review:'Onay bekliyor'}
  const rows=groups[view]
  const riskView=view==='risks'||view==='urgent'
  return <section className="daily" aria-label="Günlük yönetim özeti">
    <p className="eyebrow">{today.split('-').reverse().join('.')} · İstanbul</p>
    <h2>Günlük yönetim özeti</h2>
    <div className="daily-tabs">{Object.entries(tabs).map(([id,label])=>
      <button key={id} aria-pressed={view===id} onClick={()=>{select(id);expand(false)}}>
        {label}<strong>{groups[id].length}</strong>
      </button>)}</div>
    {riskView&&<p>Risk puanı = Olasılık × Etki. 15–25 puan acil. Eşit puanda geciken işler önce gösterilir.</p>}
    {riskView&&groups.risks.some(t=>t.score===null)&&<small>Puanı eksik riskler açık risk listesinin sonunda yer alır.</small>}
    {!rows.length&&<p>Bu grupta açık kayıt yok.</p>}
    {rows.slice(0,all?rows.length:4).map(t=><button key={t.id} className="daily-item" onClick={()=>navigate('Çalışma Alanı',t.id)}>
      <span><b>{t.title}</b><small>{t.staff_name||'Atanmamış'} · {t.overdue?'Gecikti · ':''}{t.due?t.due.split('-').reverse().join('.'):'Tarihsiz'}</small></span>
      {riskView&&<strong className={t.score>=15?'ops-danger':''}>{t.score===null?'Puan eksik':(t.score>=15?'Acil · ':'')+t.details.probability+' × '+t.details.impact+' = '+t.score}</strong>}
      <span>İncele →</span>
    </button>)}
    {rows.length>4&&<button className="text-btn" onClick={()=>expand(!all)}>{all?'İlk dördü göster':'Tümünü göster ('+rows.length+')'}</button>}
  </section>
}
