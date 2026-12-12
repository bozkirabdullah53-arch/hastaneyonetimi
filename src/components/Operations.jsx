import React,{useEffect,useState} from 'react'
import {Plus,Check,ArrowUpRight,Search,Bell,ListChecks,ChevronRight} from 'lucide-react'
import {request} from '../lib/private-api'
import './operations.css'

const statuses={pending:'Bekliyor',active:'Devam ediyor',blocked:'Engellendi',done:'Tamamlandı',cancelled:'İptal edildi'}
const priorities={low:'Düşük',normal:'Normal',high:'Yüksek',urgent:'Acil'}
const options=labels=>Object.entries(labels).map(([key,label])=><option value={key} key={key}>{label}</option>)
const time=value=>new Date(value).toLocaleString('tr-TR',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Istanbul'})
const closed=t=>['done','cancelled'].includes(t.status)
const staffOptions=list=><><option value="">Atanmamış</option>{list.map(s=><option key={s.id} value={s.id}>{s.name} {s.department}</option>)}</>

function useData(path,trigger){
  const [state,set]=useState({})
  const [revision,reload]=useState(0)
  useEffect(()=>{
    let live=true
    if(!path) return
    request(path).then(data=>{if(live)set({path,data})}).catch(()=>{if(live)set({path,failed:true})})
    return ()=>{live=false}
  },[path,trigger,revision])
  const refresh=()=>reload(v=>v+1)
  const data=path && state.path===path ? state.data : null
  const message=!path?'Önce kurum seçin.':state.path===path && state.failed?
    <>Veriler alınamadı. <button className="text-btn" onClick={refresh}>Tekrar dene</button></>:'Yükleniyor…'
  return {data,refresh,placeholder:!data && <p className="ops-message" role="status">{message}</p>}
}

export function useOperations(id,page){
  const base=id?'/workspaces/'+id:''
  const summary=useData(base && base+'/operations',page)
  useEffect(()=>{
    if(!base)return
    const timer=setInterval(()=>{if(!document.hidden)summary.refresh()},60000)
    return ()=>clearInterval(timer)
  },[base])
  return {...summary,base}
}

export function OperationStrip({ops,navigate,budget,expense}){
  if(!ops.data)return ops.placeholder
  const {open_tasks,overdue,actions,findings,unread}=ops.data
  return <section className="ops-strip" aria-label="Operasyon özeti">
    {[
      ['Açık görev',open_tasks,'Görev Merkezi','open'],
      ['Geciken görev',overdue,'Görev Merkezi','late'],
      ['Açık kalite aksiyonu',actions,'Denetim ve Kalite'],
      ['Açık denetim bulgusu',findings,'Denetim ve Kalite'],
      ['Okunmamış bildirim',unread,'Bildirimler'],
      ['Bütçe kullanımı',budget>0?'%'+(100*expense/budget).toLocaleString('tr-TR',{maximumFractionDigits:1}):'—','Bütçe']
    ].map(([label,value,page,filter])=><button key={label} onClick={()=>navigate(page,filter)}>
      <span>{label}</span><strong className={filter==='late'&&value?'ops-danger':''}>{value}</strong><ArrowUpRight size={14}/>
    </button>)}
  </section>
}

function Priority({value}){return <span className={'ops-tag '+value}>{priorities[value]}</span>}

export function Inbox({ops,navigate,isAdmin}){
  const [global,setGlobal]=useState(false)
  const [error,setError]=useState('')
  const path=global?'/admin/operation-notices':ops.base && ops.base+'/notifications'
  const list=useData(path,ops.data?.unread)
  async function read(n,open){
    setError('')
    try{
      if(!n.read_at){
        await request(path+'/'+n.id+'/read',{method:'POST',body:{}})
        list.refresh()
        ops.refresh()
      }
      if(open && n.page==='Görev Merkezi')navigate(n.page)
    }catch{setError('Bildirim okundu olarak kaydedilemedi.')}
  }
  return <section className="ops">
    <div className="ops-bar"><h2><Bell size={18}/> {global?'Tüm kurumlar':'Gelen bildirimler'}</h2>
      {isAdmin && <button className="outline" onClick={()=>setGlobal(!global)}>{global?'Kurumuma dön':'Sistem geneli'}</button>}
      <button className="text-btn" onClick={()=>{list.refresh();ops.refresh()}}>Yenile</button>
    </div>
    {error && <p role="alert">{error}</p>}{list.placeholder}
    {list.data?.length===0 && <p className="ops-message">Henüz bildirim yok. Yeni görevler burada görünecek.</p>}
    {list.data?.map(n=><div className={'ops-row '+(!global&&!n.read_at?'fresh':'')} key={n.id+(global?n.created_at:'')}>
      <div><b>{global?n.name:n.title}</b><p>{global?n.title||'Genel bildirim yok':n.description}</p>
        {n.created_at && <small>{time(n.created_at)} {global?'':n.user_id?' · Size özel':' · Kurum geneli'}</small>}</div>
      {n.priority && <Priority value={n.priority}/>}
      {!global && <>{!n.read_at?<button className="text-btn" onClick={()=>read(n,false)}><Check size={15}/> Okundu işaretle</button>:<small>Okundu · {time(n.read_at)}</small>}
        <button className="outline" onClick={()=>read(n,true)}>Görevlere git <ChevronRight size={14}/></button></>}
    </div>)}
  </section>
}

export function Tasks({ops,initial}){
  const path=ops.base && ops.base+'/tasks'
  const list=useData(path)
  const [filter,setFilter]=useState(initial||'')
  const [priority,setPriority]=useState('')
  const [search,setSearch]=useState('')
  const [form,setForm]=useState(false)
  const [busy,setBusy]=useState(false)
  const [result,setResult]=useState(null)
  if(!list.data)return list.placeholder
  const {tasks,staff}=list.data
  const write=['owner','editor','hospital_director'].includes(ops.data?.role)
  const visible=tasks.filter(t=>(!priority||priority===t.priority) &&
    (!filter || (filter==='late'?t.overdue:filter==='open'?!closed(t):filter===t.status)) &&
    [t.title,t.description,t.staff_name].join(' ').toLocaleLowerCase('tr-TR').includes(search.trim().toLocaleLowerCase('tr-TR')))
  async function save(task,patch){
    if(busy)return
    setBusy(true);setResult(null)
    try{
      await request(task?path+'/'+task.id:path,{method:task?'PATCH':'POST',body:task?{version:task.version,...patch}:patch})
      if(!task){setForm(false);setFilter('');setSearch('');setPriority('')}
      setResult({text:!task?'Görev oluşturuldu.':patch.status==='done'?'Görev tamamlandı.':'Görev güncellendi.'})
      list.refresh();ops.refresh()
    }catch{
      setResult({error:true,text:'Görev kaydedilemedi. Güncel listeyi ve alanları kontrol edip tekrar deneyin.'})
      list.refresh()
    }finally{setBusy(false)}
  }
  function create(e){
    e.preventDefault()
    const data=Object.fromEntries(new FormData(e.currentTarget))
    save(null,{...data,staffId:data.staffId||null,dueDate:data.dueDate||null})
  }
  return <section className="ops">
    <div className="ops-bar"><h2><ListChecks size={19}/> Görevler · {visible.length}</h2>
      <button className="text-btn" onClick={()=>{list.refresh();ops.refresh()}}>Yenile</button>
      {write && <button className="primary" disabled={busy} onClick={()=>setForm(!form)}><Plus size={16}/>{form?'Vazgeç':'Yeni görev'}</button>}</div>
    {!ops.data && ops.placeholder}
    {result && <p role={result.error?'alert':'status'}>{result.text}</p>}
    {form && write && <form className="ops-create" onSubmit={create}>
      <label>Görev başlığı<input autoFocus required pattern=".*\S.*" name="title" maxLength={160} placeholder="Yapılacak işi kısaca yazın"/></label>
      <label>Açıklama<textarea name="description" rows={2} maxLength={4000}/></label>
      <label>Öncelik<select name="priority" defaultValue="normal">{options(priorities)}</select></label>
      <label>Sorumlu personel<select name="staffId">{staffOptions(staff)}</select></label>
      <label>Son tarih<input type="date" name="dueDate"/></label>
      <button className="primary" disabled={busy}><Check size={16}/>{busy?'Kaydediliyor…':'Görevi oluştur'}</button>
    </form>}
    <div className="ops-bar"><Search size={16}/><input type="search" aria-label="Görev ara" placeholder="Görev veya sorumlu ara" value={search} onChange={e=>setSearch(e.target.value)}/>
      <select aria-label="Durum filtresi" value={filter} onChange={e=>setFilter(e.target.value)}><option value="">Tüm durumlar</option><option value="open">Açık görevler</option><option value="late">Gecikenler</option>{options(statuses)}</select>
      <select aria-label="Öncelik filtresi" value={priority} onChange={e=>setPriority(e.target.value)}><option value="">Tüm öncelikler</option>{options(priorities)}</select>
    </div>
    {!visible.length && <p className="ops-message">{tasks.length?'Eşleşen görev yok. Filtreleri değiştirin.':write?'İlk görevinizi Yeni görev ile oluşturun.':'Bu kurumda henüz görev yok.'}</p>}
    {visible.map(t=><details key={t.id} className="ops-task">
      <summary><ChevronRight size={15}/><b>{t.title}</b><span>{t.staff_name||'Atanmamış'}</span>
        <span className={t.overdue?'ops-danger':''}>{t.overdue?'Gecikti · ':''}{t.due?.split('-').reverse().join('.')||'Tarihsiz'}</span>
        <Priority value={t.priority}/><span className={'ops-tag '+t.status}>{statuses[t.status]}</span></summary>
      <div className="ops-detail"><p>{t.description||'Açıklama eklenmedi.'}</p>
        <small>Oluşturan {t.creator} · {time(t.created_at)} · Son güncelleme {time(t.updated_at)}
          {t.completed_at && ' · Tamamlayan '+t.finisher+' · '+time(t.completed_at)}</small>
        {write && !closed(t) && <form key={t.version} className="ops-edit" onSubmit={e=>{
          e.preventDefault()
          const v=Object.fromEntries(new FormData(e.currentTarget))
          if(v.status==='cancelled'&&!window.confirm('Görev iptal edilsin mi?'))return
          save(t,{...v,staffId:v.staffId||null,dueDate:v.dueDate||null,status:e.nativeEvent.submitter?.value||v.status})
        }}>
          <label>Durum<select name="status" defaultValue={t.status}>{options(statuses)}</select></label>
          <label>Öncelik<select name="priority" defaultValue={t.priority}>{options(priorities)}</select></label>
          <label>Sorumlu<select name="staffId" defaultValue={t.staff_id||''}>{staffOptions(staff)}</select></label>
          <label>Son tarih<input type="date" name="dueDate" defaultValue={t.due||''}/></label>
          <button disabled={busy} className="outline">Kaydet</button>
          <button disabled={busy} value="done" className="primary"><Check size={15}/>Tamamla</button>
        </form>}
      </div>
    </details>)}
  </section>
}
