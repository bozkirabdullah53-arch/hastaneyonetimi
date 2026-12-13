import React,{useState} from 'react'
import {warnings} from '../lib/early-warning'
import './early-warning.css'

const money=c=>(c/100).toLocaleString('tr-TR',{style:'currency',currency:'TRY'})
const actions={
  missing:['Plansız gider','Giderin ayını ve kategorisini doğrulayın. İlgili ay için planı kontrol edin.','Bütçe'],
  over:['Dönem aşımı','Aşımı oluşturan kayıtları ve olası mükerrer girişleri inceleyin.','Gelir-Gider'],
  near:['Kalan bütçe','Planın en az %90’ı kullanıldı. Bekleyen talepleri kalan tutarla karşılaştırın.','Bütçe'],
  full:['Limit doldu','Yeni harcama öncesinde mevcut taahhütleri ve planı gözden geçirin.','Bütçe']
}
export function EarlyWarning({records,budgets,year,month,today,navigate}){
  const [all,expand]=useState(false)
  const w=warnings(records,budgets,year,month,today)
  const exceeded=w.planMonths===12&&w.actual>w.annual
  const risk=!exceeded&&w.projection!==null&&w.projection>w.annual
  return <section className="early" aria-label="Finansal erken uyarılar">
    <h3>Finansal erken uyarılar · {year}</h3>
    {w.through>0&&<p>Ocak–{new Date(Date.UTC(year,w.through-1,1)).toLocaleDateString('tr-TR',{month:'long',timeZone:'UTC'})} · Kayıtlı gider <b>{money(w.actual)}</b>{w.draft?' · Taslaklar dahil':''}</p>}
    {w.through<month&&<p>Gelecek aylar gider hesabına dahil edilmedi.</p>}
    <div className="early-grid">
      <div>Plan · {w.planMonths}/12 ay<strong>{w.planMonths?money(w.annual):'Plan yok'}</strong></div>
      <div>Yıl sonu gider tahmini<strong>{w.projection===null?'—':money(w.projection)}</strong></div>
    </div>
    {w.reason&&<p>{w.reason}</p>}
    {w.missing>0&&w.elapsed===12&&<p>{w.missing} ayda gider kaydı yok.</p>}
    {w.projection!==null&&<details><summary>Tahmin nasıl hesaplandı?</summary>
      <p>İlk {w.elapsed} ayın aylık gider ortalaması {money(w.average)}. Kalan aylar bu ortalamayla hesaplanır. Devam eden ay seçildiyse o ay için kayıtlı gider ile ortalamanın büyüğü kullanılır. Mevsimsellik ve fiyat değişimleri hesaba katılmaz.</p>
    </details>}
    {(exceeded||risk)&&<div className="early-alert">
      <b>{exceeded?'Yıllık plan aşıldı':'Yıl sonu aşım riski'} · {money((exceeded?w.actual:w.projection)-w.annual)}</b>
      <p>{exceeded?'Kayıtlı gider yıllık planı geçti. En yüksek sapmalı kalemleri doğrulayın.':'Mevcut harcama hızı sürerse yıllık plan aşılabilir. Kalan ayların gider senaryolarını karşılaştırın.'}</p>
      <button className="text-btn" onClick={()=>navigate('Mali Analiz')}>Mali analizi aç →</button>
    </div>}
    {w.projection!==null&&!risk&&!exceeded&&<p>Tahmine göre yıl sonunda kalan bütçe {money(w.annual-w.projection)}.</p>}
    {w.signals.slice(0,all?w.signals.length:3).map(s=>{
      const [label,action,page]=actions[s.type]
      return <div className="early-row" key={s.name+'-'+s.type}>
        <b>{s.name} · {label}{s.type!=='full'?' '+money(s.amount):''}</b>
        {s.type!=='missing'&&<small>Planlı aylarda gider {money(s.spent)} / plan {money(s.plan)}</small>}
        <p>{action}</p><button className="text-btn" onClick={()=>navigate(page)}>{page} →</button>
      </div>
    })}
    {w.signals.length>3&&<button className="text-btn" onClick={()=>expand(!all)}>{all?'Daha az göster':'Tüm uyarılar ('+w.signals.length+')'}</button>}
  </section>
}
