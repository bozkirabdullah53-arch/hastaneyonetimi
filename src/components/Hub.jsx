import React,{useState} from 'react'
import {ArrowRight,Check,CalendarDays,Plus,History,Search} from 'lucide-react'
import {request} from '../lib/private-api'
import {useData} from './Operations'
import './hub.css'

const types={
 quality:['DÖF','cause:Kök neden'],document:['Doküman','reference:Belge kodu ve sürüm'],
 risk:['Risk','probability:Olasılık (1–5)','impact:Etki (1–5)'],contract:['Sözleşme','vendor:Tedarikçi','amount:Tutar (₺)'],
 maintenance:['Bakım ve arıza','equipment:Ekipman'],training:['Eğitim','subject:Konu'],
 meeting:['Toplantı','decision:Karar'],purchase:['Satın alma','amount:Tutar (₺)'],asset:['Demirbaş','serial:Sicil numarası'],
 survey:['Anket','question:Soru'],goal:['Hedef','target:Hedef değer','actual:Gerçekleşen'],approval:['Onay talebi','subject:Konu']
}
const numbers=['amount','probability','impact','target','actual']
const stages={working:'Çalışılıyor',returned:'İade edildi',review:'Onay bekliyor',approved:'Onaylandı',archived:'Arşiv'}
const response={document:'read',training:'attend',survey:'respond'}
const events={read:'Okudum ve anladım',attend:'Katılım bildir',respond:'Yanıtla',submit:'Kanıtla onaya gönder',approve:'Onayla',return:'İade et',archive:'Arşivle',comment:'Yorum ekle',status:'Durum'}
const status={pending:'Bekliyor',active:'Devam ediyor',blocked:'Engellendi',done:'Tamamlandı',cancelled:'İptal edildi'}
const date=d=>d?.split('-').reverse().join('.')||'Tarih yok'
const cash=x=>x.toLocaleString('tr-TR',{style:'currency',currency:'TRY'})
const choices=map=>Object.entries(map).map(([id,label])=><option key={id} value={id}>{label}</option>)
const fields=kind=>types[kind].slice(1).map(x=>x.split(':'))
const open=t=>!['done','cancelled'].includes(t.status)
const day=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Istanbul'}).format(new Date())

export function Timeline({base,id,version}){
  const data=useData(base+'/tasks/'+id+'/timeline',version)
  return <div className="hub-history"><b><History size={14}/> İşlem geçmişi</b>{data.placeholder}
    {data.data?.map((e,i)=><p key={i}><small>{new Date(e.recorded_at).toLocaleString('tr-TR')} · {e.name}</small><br/>{events[e.event]} · {e.event==='status'?status[e.note]:e.note}</p>)}</div>
}

function QualityBoard({findings,items,openRow,add,write,navigate,today}){
  const [query,search]=useState('')
  const [filter,select]=useState('')
  const grouped=new Map()
  for(const t of items){
    if(t.kind!=='quality'||!t.finding_id)continue
    if(!grouped.has(t.finding_id))grouped.set(t.finding_id,[])
    grouped.get(t.finding_id).push(t)
  }
  const groups=findings.map(f=>{
    const actions=grouped.get(f.id)||[]
    const pending=actions.filter(t=>!['approved','archived'].includes(t.stage))
    const late=pending.some(t=>t.overdue)||!!(f.recheck_due&&f.recheck_due<today)
    const state=pending.length?'open':f.status==='recheck_failed'?'failed':actions.length?'ready':'empty'
    return {f,actions,pending,late,state}
  }).sort((a,b)=>Number(b.late)-Number(a.late)||(a.f.recheck_due||'9999').localeCompare(b.f.recheck_due||'9999'))
  const labels={empty:'Faaliyet bekliyor',open:'Devam ediyor',ready:'Etkinlik kontrolü bekliyor',failed:'Son kontrol etkisiz'}
  const visible=groups.filter(({f,actions,late,state})=>(!filter||(filter==='late'?late:filter===state))&&
    [f.department,f.source_question_id,f.finding_text,f.owner_label,...actions.flatMap(t=>[t.title,t.staff_name,t.details?.cause])].join(' ').toLocaleLowerCase('tr').includes(query.trim().toLocaleLowerCase('tr')))
  return <section className="quality-board" aria-label="DÖF takibi">
    <h3>Açık bulgular ve düzeltici faaliyetler</h3>
    <div className="hub-bar">
      <input type="search" aria-label="Bulgu ara" value={query} onChange={e=>search(e.target.value)} placeholder="Bulgu, birim veya kök neden"/>
      <select aria-label="Bulgu durumu" value={filter} onChange={e=>select(e.target.value)}>
        <option value="">Tüm açık bulgular</option>{choices({...labels,late:'Gecikenler'})}
      </select>
      <small role="status">{visible.length} / {groups.length} bulgu</small>
      <button onClick={()=>navigate('Denetim ve Kalite')}>Denetim ve Kalite’yi aç</button>
    </div>
    {!visible.length&&<p>{groups.length?'Arama veya filtreyle eşleşen bulgu yok.':'Açık bulgu yok.'}</p>}
    {visible.map(({f,actions,pending,late,state})=><section className="quality-case" key={f.id}>
      <small>{f.department} · {f.source_question_id} {late&&<b className="ops-danger"> · Gecikti</b>}</small>
      <h4>{f.finding_text}</h4>
      <div>{f.owner_label||'Sorumlu belirtilmedi'} · Tekrar kontrol {date(f.recheck_due)}</div>
      <p><b>{labels[state]}</b> · {actions.length-pending.length} / {actions.length} faaliyet onaylandı</p>
      {f.status==='recheck_failed'&&state==='open'&&<p>Son kontrol etkisiz. Yeni faaliyetler izleniyor.</p>}
      {actions.length>0&&<progress aria-label="Onaylanan faaliyetler" value={actions.length-pending.length} max={actions.length}/>}
      {actions.map(t=><button className="hub-row" key={t.id} onClick={()=>openRow(t)}>
        <span><b>{t.title}</b><br/>{t.staff_name||'Atanmamış'} · {date(t.due)}<br/>Kök neden · {t.details?.cause||'Belirtilmedi'}</span>
        <span>{stages[t.stage]} <ArrowRight size={14}/></span>
      </button>)}
      {write&&<button className="outline" onClick={()=>add(f.id)}>Bu bulguya faaliyet ekle</button>}
    </section>)}
  </section>
}

function NewCase({hub,staff,save,busy,initial,previous,findingId}){
  const [kind,choose]=useState(previous?.kind||initial||'quality')
  const eligible=staff.filter(s=>s.assignable)
  function submit(e){
    e.preventDefault()
    const data=Object.fromEntries(new FormData(e.currentTarget))
    const details=Object.fromEntries(fields(kind).map(([k])=>[k,numbers.includes(k)?Number(data[k]):data[k]]))
    save('cases',{kind,title:data.title,staffId:data.staffId,dueDate:data.dueDate,description:data.description,
      previousId:previous?.id||null,findingId:data.findingId||null,details})
  }
  return <form className="hub-form" onSubmit={submit}>
    <label>Kayıt türü<select value={kind} disabled={!!previous} onChange={e=>choose(e.target.value)}>{choices(Object.fromEntries(Object.entries(types).map(([k,v])=>[k,v[0]])))}</select></label>
    <label>Başlık<input name="title" defaultValue={previous?.title} required maxLength={160}/></label>
    {kind==='quality'&&<label className="wide">Açık denetim bulgusu<select name="findingId" defaultValue={findingId||""} required><option value="">Bulgu seçin</option>{hub.findings.map(f=><option key={f.id} value={f.id}>{f.department} · {f.source_question_id} · {f.finding_text}</option>)}</select></label>}
    {fields(kind).map(([k,l])=><label key={k}>{l}<input name={k} required maxLength={500} type={numbers.includes(k)?'number':'text'} step={kind==='risk'?1:'any'} min={kind==='risk'?1:k==='amount'?0:undefined} max={kind==='risk'?5:undefined}/></label>)}
    <label>Sorumlu<select name="staffId" required><option value="">Hesabı eşlenmiş personel seçin</option>{eligible.map(s=><option key={s.id} value={s.id}>{s.name} · {s.department}</option>)}</select></label>
    <label>Son tarih<input name="dueDate" type="date" required/></label>
    <label className="wide">Açıklama<textarea name="description" maxLength={3000}/></label>
    <small className="wide">Kurum üyeleri bu kaydı görebilir. Hassas bilgi girmeyin. Sorumludan farklı bir yönetici onaylar. {!eligible.length&&'Önce bir yönetici yazma yetkili bir hesabı personelle eşlemeli.'}</small>
    <button className="primary" disabled={busy||!eligible.length}><Check size={16}/>Kaydet ve ata</button>
  </form>
}

export function Hub({ops,navigate,initial}){
  const source=useData(ops.base&&ops.base+'/hub')
  const list=useData(ops.base&&ops.base+'/tasks')
  const [tab,select]=useState(initial?.length===36?'all':initial||history.state?.hubTab||'focus')
  const [kind,filter]=useState(initial==='quality'?'quality':history.state?.hubKind||'')
  const [form,create]=useState(null)
  const [q,search]=useState('')
  const [id,detail]=useState(initial?.length===36?initial:'')
  const [busy,lock]=useState(false)
  const [message,tell]=useState(null)
  const [rev,refresh]=useState(0)
  const hub=source.data
  if(!hub||!list.data)return source.placeholder||list.placeholder
  const write=hub.role!=='viewer'
  const {staff,tasks}=list.data
  const byId=new Map(hub.cases.map(c=>[c.task_id,c]))
  const items=tasks.map(t=>({...t,...byId.get(t.id)}))
  const tabs={focus:'Öncelikler',quality:'DÖF takibi',mine:'Bana atananlar',review:'Onay merkezi',calendar:'Takvim',board:'Pano',all:'Kayıtlar',archive:'Arşiv',...(hub.manager?{links:'Hesap eşleme'}:{})}
  const today=day()
  const focus=t=>open(t)&&(hub.manager||t.mine||t.authored)
  const rows=items.filter(t=>!kind||kind===t.kind).filter(t=>({
    board:t.stage!=='archived',focus:focus(t),mine:t.mine&&open(t),review:t.stage==='review',calendar:open(t)&&t.due,all:t.stage!=='archived',archive:t.stage==='archived'
  })[tab]).filter(t=>[t.title,t.staff_name,t.description,t.finding_text,t.id,...Object.values(t.details||{})].join(' ').toLocaleLowerCase('tr-TR').includes(q.toLocaleLowerCase('tr-TR')))
    .sort((a,b)=>(tab==='focus'?(Number(b.overdue)-Number(a.overdue)||Number(b.priority==='urgent')-Number(a.priority==='urgent')):0)||(a.due||'9999').localeCompare(b.due||'9999'))
  const t=items.find(x=>x.id===id)
  function go(key){select(key);filter('');search('');detail('');create(null);tell(null)}
  function openRow(row){
    if(!id)history.replaceState({...history.state,hubTab:tab,hubKind:kind},'')
    navigate('Çalışma Alanı',row.id)
  }
  async function save(path,body){
    if(busy)return
    lock(true);tell(null)
    try{
      const result=await request(ops.base+'/'+path,{method:'POST',body})
      if(path==='cases'){go('all');detail(result.id)}
      tell({text:'Kaydedildi.'})
      refresh(x=>x+1);list.refresh();source.refresh();ops.refresh()
    }catch{tell({error:true,text:'Kaydedilemedi. Yetkiyi, güncel durumu, hesap eşlemesini ve ayrı bir onaylayıcı bulunduğunu kontrol edin.'})}
    finally{lock(false)}
  }
  return <section className="hub">
    <div className="hub-bar">{Object.entries(tabs).map(([key,label])=><button key={key} aria-pressed={tab===key} onClick={()=>navigate('Çalışma Alanı',key==='focus'?'':key)}>{key==='calendar'&&<CalendarDays size={15}/>}{label}</button>)}
      {write&&<button className="primary" onClick={()=>{create(form?null:{});detail('')}}><Plus size={15}/>{form?'Vazgeç':'Yeni çalışma'}</button>}</div>
    {message&&<p role={message.error?'alert':'status'}>{message.text}</p>}
    {form?<NewCase hub={hub} staff={staff} save={save} busy={busy} previous={form.previous} findingId={form.findingId} initial={kind}/>:
    tab==='quality'?<QualityBoard findings={hub.findings} items={items} openRow={openRow} add={findingId=>create({findingId})} write={write} navigate={navigate} today={today}/>:
    tab==='links'&&hub.manager?<form className="hub-form" onSubmit={e=>{e.preventDefault();if(window.confirm('Bu kişinin açık görevleri seçilen hesaba iletilecek. Eşlemeyi onaylıyor musunuz?'))save('links',Object.fromEntries(new FormData(e.currentTarget)))}}>
      <label>Personel<select name="staffId" required><option value="">Personel seçin</option>{staff.filter(s=>!hub.members.some(m=>m.staff_id===s.id)).map(s=><option value={s.id} key={s.id}>{s.name} · {s.department} · {s.id.slice(0,8)}</option>)}</select></label>
      <label>Kurum üyesi<select name="userId" required><option value="">Hesap seçin</option>{hub.members.filter(m=>!m.staff_id).map(m=><option value={m.user_id} key={m.user_id}>{m.name} · {m.email}</option>)}</select></label>
      <button disabled={busy} className="primary">Eşleştir</button>
      {hub.members.filter(m=>m.staff_id).map(m=><p className="wide" key={m.user_id}>{staff.find(s=>s.id===m.staff_id)?.name} → {m.email}</p>)}
    </form>:<>
      <div className="hub-bar"><Search size={16}/><input type="search" aria-label="Çalışma ara" placeholder="Başlık, kişi, bulgu veya kod" value={q} onChange={e=>search(e.target.value)}/>
        <select value={kind} aria-label="Kayıt türü" onChange={e=>filter(e.target.value)}><option value="">Tüm türler</option>{choices(Object.fromEntries(Object.entries(types).map(([k,v])=>[k,v[0]])))}</select>
        <small>{rows.length} kayıt · {rows.filter(x=>x.overdue).length} gecikti</small>
      </div>
      <div className={'hub-grid '+(t?'split':'')}><div>
        {!rows.length&&<p>Bu görünümde kayıt yok. Diğer çalışmalar için Kayıtlar sekmesini açın.</p>}
        {tab==='board'?<div className="hub-board">{[['Bekliyor',r=>r.status==='pending'&&!r.stage],['Çalışılıyor',r=>r.stage==='working'||r.status==='active'],['Engel ve iade',r=>r.status==='blocked'||r.stage==='returned'],['Onay',r=>r.stage==='review'],['Tamamlandı',r=>r.status==='done'],['İptal',r=>r.status==='cancelled']].map(([label,match])=><div key={label}><h4>{label} · {rows.filter(match).length}</h4>{rows.filter(match).map(r=><button key={r.id} aria-pressed={id===r.id} onClick={()=>openRow(r)}>{r.title} · {date(r.due)}</button>)}</div>)}</div>:rows.map((r,i)=><React.Fragment key={r.id}>
          {tab==='calendar'&&r.due!==rows[i-1]?.due&&<h4>{date(r.due)}</h4>}
          <button className="hub-row" aria-pressed={id===r.id} onClick={()=>openRow(r)}>
            <span><small>{types[r.kind]?.[0]||'Görev'} · {r.id.slice(0,8)}</small><br/><b>{r.title}</b><br/>{r.staff_name||'Atanmamış'}</span>
            <span>{stages[r.stage]||status[r.status]}<br/><small className={r.overdue?'ops-danger':''}>{r.overdue?'Gecikti · ':r.due===today?'Bugün · ':''}{date(r.due)}</small></span><ArrowRight size={15}/>
          </button></React.Fragment>)}
      </div>
      {t&&<article key={id}><button className="text-btn" onClick={()=>navigate('Çalışma Alanı',t.kind==='quality'?'quality':'all')}>Ayrıntıyı kapat</button><h3>{t.title}</h3>
        <p>{t.staff_name} · {date(t.due)} · {stages[t.stage]||status[t.status]}</p><p>{t.description}</p>
        {t.finding_text&&<p>Bulgu · {t.finding_text}</p>}
        {t.kind&&fields(t.kind).map(([k,l])=><p key={k}>{l} · {k==='amount'?cash(t.details[k]):t.details[k]}</p>)}
        {t.kind==='risk'&&<b>Risk puanı {t.details.probability*t.details.impact} / 25</b>}
        {response[t.kind]&&t.stage==='approved'&&<p>Katılım / yanıt · {t.replies} · Yanıtlar isimle kaydedilir ve kurum içinde görünür.</p>}
        {t.previous_id&&<button className="text-btn" onClick={()=>navigate('Çalışma Alanı',t.previous_id)}>Önceki sürüm</button>}
        {!t.kind&&<button className="outline" onClick={()=>navigate('Görev Merkezi',t.id)}>Görevi aç</button>}
        {write&&t.kind==='document'&&t.stage==='approved'&&!items.some(r=>r.previous_id===id)&&<button className="outline" onClick={()=>create({previous:t})}>Yeni revizyon</button>}
        {write&&<form key={rev} onSubmit={e=>{e.preventDefault();save('steps',{taskId:id,version:t.case_version||0,event:e.nativeEvent.submitter?.value||'comment',note:e.currentTarget.elements.note.value})}}>
          <label>Yorum, kanıt referansı veya karar gerekçesi<textarea required name="note" minLength={3} maxLength={500}/></label>
          <div className="hub-bar">{['comment',...(response[t.kind]&&t.stage==='approved'?[response[t.kind]]:[]),...(t.mine&&['working','returned'].includes(t.stage)?['submit']:[]),...(hub.manager&&!t.mine&&t.stage==='review'?['approve','return']:[]),...(hub.manager&&t.stage==='approved'?['archive']:[])].map(k=><button key={k} disabled={busy} value={k} className={k==='comment'?'outline':'primary'}>{events[k]}</button>)}</div>
        </form>}
        {t.kind==='goal'&&t.details.target>0&&<p>Gerçekleşme · %{(t.details.actual*100/t.details.target).toLocaleString('tr-TR',{maximumFractionDigits:1})}</p>}
        <Timeline base={ops.base} id={id} version={rev}/>
      </article>}</div></>}
  </section>
}
import {model} from '../lib/planning'
export function Planning({records,budgets,year,month,navigate}){
 const [through,cut]=useState(month+1)
 const [delta,change]=useState(0)
 const {actual,annual,forecast,months,rows}=model(records,budgets,year,through,delta)
 return <section className="hub">
   <div className="hub-form">
     <label>{year} · Gerçekleşen son ay<select value={through} onChange={e=>cut(Number(e.target.value))}>{Array.from({length:12},(_,i)=><option key={i} value={i+1}>{new Date(2020,i,1).toLocaleString('tr-TR',{month:'long'})}</option>)}</select></label>
     <label>Sonraki aylarda gider değişimi %{delta}<input type="range" min="-50" max="100" value={delta} onChange={e=>change(Number(e.target.value))}/></label>
     <div><small>Gerçekleşen gider</small><h3>{cash(actual)}</h3></div>
     <div><small>Yıl sonu senaryosu</small><h3>{forecast===null?'Eksik ay':cash(forecast)}</h3></div>
     <p className="wide">{months}/{through} ayda gider kaydı var. Kayıtlı ayların tam olduğu varsayılır. Kalan aylar dönem ortalaması ve seçilen değişimle hesaplanır. {annual>0?'Kayıtlı yıl bütçesi '+cash(annual):'Yıl bütçesi yok.'} {forecast!==null&&annual>0?' Tahmini fark '+cash(forecast-annual):''}</p>
   </div>
   <div className="scenario-chart">
    {[[ 'Gerçekleşen gider',actual],['Yıl sonu tahmini',forecast],['Yıllık bütçe',annual||null]].map(([title,n])=>
      <div key={title}><span>{title}</span><strong>{n===null?'—':cash(n)}</strong>
       <i><em style={{width:(n||0)*100/Math.max(actual,annual,forecast||0,1)+'%'}}/></i></div>)}
    <button className="text-btn" disabled={!delta} onClick={()=>change(0)}>Değişimi sıfırla</button>
   </div>
   <div className="hub-bar"><b>Ocak – {through}. ay · Kategori sapmaları</b><button className="outline" onClick={()=>navigate('Bütçe')}>Bütçeyi aç</button><button className="outline" onClick={()=>navigate('Gelir-Gider')}>Kayıtları aç</button></div>
   {!rows.length&&<p>Bu yıl için kayıt bulunamadı.</p>}
   {rows.map(r=><div className="hub-row" key={r.name}><b>{r.name}</b><span>Plan {cash(r.target)} · Gider {cash(r.used)}</span><b className={r.gap>0?'ops-danger':''}>{cash(r.gap)}</b></div>)}
 </section>
}

export function Brief({ops,navigate}){
 const list=useData(ops.base&&ops.base+'/tasks',ops.data?.unread)
 if(!list.data||!ops.data)return null
 const mine=list.data.tasks.filter(t=>t.mine&&open(t))
 const team=['owner','hospital_director'].includes(ops.data.role)
 const active=list.data.tasks.filter(t=>open(t)&&(team||t.mine||t.authored))
 const reviews=active.filter(t=>t.stage==='review')
 const next=active.filter(t=>t.overdue||t.due===day()||t.priority==='urgent'||t.stage==='review')
   .sort((a,b)=>Number(b.overdue)-Number(a.overdue)||(a.due||'9999').localeCompare(b.due||'9999'))
 return <section className="hub">
   <div className="hub-bar"><b>{team?'Kurum gündemi':'Bugünkü işlerim'}</b>
     <button onClick={()=>navigate('Çalışma Alanı','mine')}>Bana atananlar · {mine.length}</button>
     <button onClick={()=>navigate('Çalışma Alanı','review')}>Onay bekleyen · {reviews.length}</button>
     <button onClick={()=>navigate('Çalışma Alanı','calendar')}>Takvimi aç</button>
   </div>
   {!next.length&&<p>Bugün için acil, gecikmiş veya onay bekleyen iş yok.</p>}
   {next.slice(0,4).map(t=><button className="hub-row" key={t.id} onClick={()=>navigate('Görev Merkezi',t.id)}><b>{t.title}</b><span>{t.staff_name} · {t.overdue?'Gecikti':t.stage==='review'?'İncelenecek':date(t.due)}</span><ArrowRight size={16}/></button>)}
 </section>
}
