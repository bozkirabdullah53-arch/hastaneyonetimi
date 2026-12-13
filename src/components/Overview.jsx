import React,{useState} from 'react'
import {ArrowUpRight,ArrowDownLeft,Scale,ChartColumn,Table2,ChartLine,CalendarDays} from 'lucide-react'
import './insights.css'

const money=n=>n.toLocaleString('tr-TR',{style:'currency',currency:'TRY',minimumFractionDigits:0,maximumFractionDigits:2})
const pct=n=>n.toLocaleString('tr-TR',{style:'percent',maximumFractionDigits:1})
const short=n=>n.toLocaleString('tr-TR',{notation:'compact',maximumFractionDigits:1})
const show=(n,has)=>has?money(n):'—'

export function Overview({records,months,year,month,allowed,period,budget,hasPlan,navigate,selectMonth}){
 const [view,setView]=useState('bar')
 const [preview,setPreview]=useState(null)
 const series=months.map((name,i)=>({name,i,label:name+' '+year,income:0,expense:0,inc:0,exp:0,cash:0}))
 let latest=0
 for(const r of records){
   const d=series.find(s=>s.label===r.month)
   if(!d)continue
   const cents=Math.round(r.amount*100)
   if(r.kind==='Gelir'){
     d.income+=cents;d.inc++
     if(r.category==='Tahsilat'||r.measurementBasis==='cash')d.cash+=cents
   }else if(r.kind==='Gider'){d.expense+=cents;d.exp++}
   if(allowed.includes(d.label))latest=Math.max(latest,Date.parse(r.updatedAt)||0)
 }
 const sum=key=>series.reduce((a,d)=>a+(allowed.includes(d.label)?d[key]:0),0)
 const inc=sum('inc'),exp=sum('exp'),income=sum('income')/100,expense=sum('expense')/100
 const balance=(sum('income')-sum('expense'))/100
 const used=budget>0?expense/budget:null
 const current=series[preview??month]
 const peak=Math.max(...series.flatMap(d=>[d.income,d.expense]))/100
 const unit=10**Math.floor(Math.log10(peak||1))
 const ceiling=Math.ceil((peak||1)/unit*2)*unit/2
 const yearCount=series.filter(d=>d.inc+d.exp).length
 const fraction=v=>100*v/(ceiling*100)
 const point=(d,key)=>[(d.i+.5)*50,180-1.8*fraction(d[key])]
 return <div className="insights">
  <div className="period-note"><CalendarDays size={15}/><b>{period}</b><span>{inc+exp} mali kayıt</span>
    {latest>0&&<small>Son kayıt güncellemesi · {new Date(latest).toLocaleString('tr-TR',{timeZone:'Europe/Istanbul',dateStyle:'medium',timeStyle:'short'})}</small>}
  </div>
  <div className="money-line">
   {[
    ['Toplam gelir',income,inc,ArrowDownLeft,'gelir'],
    ['Toplam gider',expense,exp,ArrowUpRight,'gider'],
    ['Faaliyet dengesi',balance,inc+exp,Scale,'']
   ].map(([label,value,count,Icon,key])=><button key={label} className={'amount-cell '+(key||'net')} onClick={()=>navigate('Gelir-Gider',key)}>
    <span><Icon size={17}/>{label}<ArrowUpRight size={15}/></span>
    <strong>{show(value,count)}</strong>
    <small>{!count?'Kayıt yok':key?count+' kayıt':balance<0?'Gider fazlası':balance>0?'Gelir fazlası':'Dengede'}</small>
   </button>)}
  </div>
  <div className="insight-columns">
   <section className="trend-block">
    <div className="trend-title"><div><p className="eyebrow">MALİ YIL · {year}</p><h2>Gelir ve gider</h2></div>
     <div className="plot-views">{[['bar',ChartColumn,'Sütun'],['line',ChartLine,'Çizgi'],['table',Table2,'Tablo']].map(([id,Icon,label])=><button key={id} aria-label={label} title={label} aria-pressed={view===id} onClick={()=>{setView(id);setPreview(null)}}><Icon size={16}/></button>)}</div>
    </div>
    {!yearCount?<div className="plot-empty"><ChartColumn size={30}/><b>Bu mali yılda henüz kayıt yok</b><button className="outline" onClick={()=>navigate('Gelir-Gider')}>Gelir ve giderleri aç</button></div>:
    view==='table'?<div className="trend-table"><table><thead><tr>{['Ay','Gelir','Gider','Denge'].map(l=><th key={l}>{l}</th>)}</tr></thead><tbody>
      {series.map(d=><tr key={d.i}><th><button className="text-btn" onClick={()=>selectMonth(d.i)}>{d.name}</button></th>
       <td>{show(d.income/100,d.inc)}</td><td>{show(d.expense/100,d.exp)}</td><td>{show((d.income-d.expense)/100,d.inc+d.exp)}</td></tr>)}
     </tbody></table></div>:<>
     <div className="plot-key"><span>Gelir</span><span>Gider</span><small>{yearCount}/12 ayda kayıt var</small></div>
     <div className="plot-area" onMouseLeave={()=>setPreview(null)}>
      {[0,1,2,3,4].map(i=><div key={i} className="plot-tick" style={{bottom:i*25+'%'}}><span>{short(ceiling*i/4)}</span></div>)}
      {view==='line'&&<svg aria-hidden="true" viewBox="0 0 600 180" preserveAspectRatio="none">
       {['income','expense'].map((key,j)=><g key={key} stroke={j?'var(--outflow)':'var(--inflow)'} strokeWidth="2.7">
         {series.map((d,i)=>{
           if(!(j?d.exp:d.inc))return null
           const [x,y]=point(d,key),prev=series[i-1]
           return <g key={i}>{(j?prev?.exp:prev?.inc)>0&&<line x1={point(prev,key)[0]} y1={point(prev,key)[1]} x2={x} y2={y} vectorEffect="non-scaling-stroke"/>}
             <circle cx={x} cy={y} r="3" fill="var(--bg-elevated)"/></g>
         })}
       </g>)}
      </svg>}
      {series.map(d=><button key={d.i} aria-pressed={allowed.includes(d.label)} className={preview===d.i?'peek':''}
        aria-label={d.label+' · Gelir '+show(d.income/100,d.inc)+' · Gider '+show(d.expense/100,d.exp)}
        onMouseEnter={()=>setPreview(d.i)} onFocus={()=>setPreview(d.i)} onBlur={()=>setPreview(null)}
        onClick={()=>{selectMonth(d.i);setPreview(null)}}>
        {view==='bar'&&<><i style={{height:fraction(d.income)+'%'}}/><i style={{height:fraction(d.expense)+'%'}}/></>}
        <span>{d.name.slice(0,3)}</span>
      </button>)}
     </div>
     <div className="plot-caption"><b>{current.name}</b><span>Gelir {show(current.income/100,current.inc)}</span><span>Gider {show(current.expense/100,current.exp)}</span></div>
     <small>Ay seçerek özeti güncelleyin.{view==='line'&&' Çizgiler kayıtsız aylarda kesilir.'}</small>
    </>}
   </section>
   <section className="budget-focus">
    <div className="trend-title"><div><p className="eyebrow">SEÇİLİ DÖNEM</p><h2>Bütçe kullanımı</h2></div>
     <button className="icon-btn" aria-label="Bütçeyi aç" onClick={()=>navigate('Bütçe')}><ArrowUpRight size={18}/></button>
    </div>
    <div className="gauge-zone">
     <svg aria-hidden="true" viewBox="0 0 220 126"><path d="M15 110 A95 95 0 0 1 205 110" fill="none" stroke="var(--border)" strokeWidth="15" strokeLinecap="round"/>
     {used>0&&<path d="M15 110 A95 95 0 0 1 205 110" fill="none" stroke={used>1?'var(--danger)':'var(--inflow)'} strokeWidth="15" strokeLinecap="round" pathLength="100" strokeDasharray={Math.min(100,used*100)+' 100'}/>}</svg>
     <strong>{used===null?'—':pct(used)}</strong>
     <small>{!hasPlan?'Bütçe girilmedi':!budget?'Plan sıfır':used>1?'Bütçe aşıldı':!exp?'Gider kaydı yok':'Gider / plan'}</small>
    </div>
    <dl>{[['Planlanan',show(budget,hasPlan)],[hasPlan&&expense>budget?'Plan üzeri':'Kalan',show(Math.abs(budget-expense),hasPlan)],['Gelir / gider',expense?pct(income/expense):'—'],['Nakit ve tahsilat payı',income?pct(sum('cash')/sum('income')):'—']].map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
   </section>
  </div>
 </div>
}
