import {remindersFor} from '../lib/reminders'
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

export function useData(path,trigger){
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
    const resume=()=>{if(!document.hidden)summary.refresh()}
    document.addEventListener('visibilitychange',resume)
    return ()=>{clearInterval(timer);document.removeEventListener('visibilitychange',resume)}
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
      ['Açık kalite aksiyonu',actions,'Çalışma Alanı','quality'],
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
  const tasks=useData(!global&&ops.data?.role&&ops.base?ops.base+'/tasks':'',ops.data)
  const reminders=remindersFor(tasks.data?.tasks||[],ops.data?.role)
  async function read(n,open){
    setError('')
    try{
      if(!n.read_at){
        await request(path+'/'+n.id+'/read',{method:'POST',body:{}})
        list.refresh()
        ops.refresh()
      }
      if(open && n.page==='Görev Merkezi')navigate(n.page,n.task_id||"")
    }catch{setError('Bildirim okundu olarak kaydedilemedi.')}
  }
  return <section className="ops">
    <div className="ops-bar"><h2><Bell size={18}/> {global?'Tüm kurumlar':'Gelen bildirimler'}</h2>
      {isAdmin && <button className="outline" onClick={()=>setGlobal(!global)}>{global?'Kurumuma dön':'Sistem geneli'}</button>}
      <button className="text-btn" onClick={()=>{list.refresh();ops.refresh()}}>Yenile</button>
    </div>
    {!global&&ops.data?.role&&tasks.placeholder}
    {!global&&reminders.length>0&&<section className="due-groups" aria-label="Görev hatırlatmaları">
      <h3>Görev hatırlatmaları</h3>
      {reminders.map(([label,items])=><details key={label} open={label==='Geciken'}>
        <summary>{label} · {items.length}</summary>
        {items.map(t=><div className="ops-row" key={t.id}>
          <div><b>{t.title}</b><p>{t.staff_name||'Atanmamış'} · {t.due.split('-').reverse().join('.')}</p></div>
          <Priority value={t.priority}/>
          <button className="outline" onClick={()=>navigate('Görev Merkezi',t.id)}>İncele</button>
        </div>)}
      </details>)}
    </section>}
    {error && <p role="alert">{error}</p>}{list.placeholder}
    {list.data?.length===0 && <p className="ops-message">Gelen kutusunda kayıtlı bildirim yok.</p>}
    {list.data?.map(n=><div className={'ops-row '+(!global&&!n.read_at?'fresh':'')} key={n.id+(global?n.created_at:'')}>
      <div><b>{global?n.name:n.title}</b><p>{global?n.title||'Genel bildirim yok':n.description}</p>
        {n.created_at && <small>{time(n.created_at)} {global?'':n.user_id?' · Size özel':' · Kurum geneli'}</small>}</div>
      {n.priority && <Priority value={n.priority}/>}
      {!global && <>{!n.read_at?<button className="text-btn" onClick={()=>read(n,false)}><Check size={15}/> Okundu işaretle</button>:<small>Okundu · {time(n.read_at)}</small>}
        <button className="outline" onClick={()=>read(n,true)}>Görevlere git <ChevronRight size={14}/></button></>}
    </div>)}
  </section>
}

const noReceipt=t=>t.staff_id&&!closed(t)&&!t.staff_seen_at

function TeamProgress({tasks,scope,person,selectPerson,filter,selectFilter}){
  const people=[...new Map(tasks.filter(t=>t.staff_id).map(t=>[t.staff_id,t.staff_name])).entries()]
    .sort((a,b)=>a[1].localeCompare(b[1],'tr'))
  const eligible=scope.filter(t=>t.status!=='cancelled').length
  const done=scope.filter(t=>t.status==='done').length
  const metrics=[
    ['open','Açık',scope.filter(t=>!closed(t)).length],
    ['late','Geciken',scope.filter(t=>t.overdue).length],
    ['missing','Onay kaydı yok',scope.filter(noReceipt).length],
    ['done','Tamamlanan',done]
  ]
  return <section className="team-progress" aria-label="Ekip takibi">
    <div className="ops-bar"><h3>Ekip takibi</h3>
      <select aria-label="Sorumlu filtresi" value={person} onChange={e=>selectPerson(e.target.value)}>
        <option value="">Tüm ekip ve atanmamış işler</option>
        <option value="none">Atanmamış işler</option>
        {people.map(([id,name])=><option key={id} value={id}>{name}</option>)}
      </select>
    </div>
    <div className="team-metrics">{metrics.map(([id,label,count])=>
      <button key={id} aria-pressed={filter===id} onClick={()=>selectFilter(filter===id?'':id)}>
        {label}<strong>{count}</strong>
      </button>)}</div>
    <p>{eligible?'Tamamlanma %'+Math.round(100*done/eligible)+' · '+done+' / '+eligible+' görev':'Oran hesaplanacak görev yok'} · İptaller hariç</p>
    {eligible>0&&<progress aria-label="Tamamlanma" value={done} max={eligible}/>}
    <small>Yalnızca açık ve atanmış işlerin son sürümündeki “Okudum” onayı sayılır. Onay yetkisi olmayan personel de “Onay kaydı yok” grubuna girer.</small>
  </section>
}

export function Tasks({ops,initial,navigate}){
  const path=ops.base && ops.base+'/tasks'
  const list=useData(path)
  const [filter,setFilter]=useState(initial?.length===36?'':initial||'')
  const [person,setPerson]=useState('')
  const [target,setTarget]=useState(initial?.length===36?initial:'')
  const [priority,setPriority]=useState('')
  const [search,setSearch]=useState('')
  const [form,setForm]=useState(false)
  const [busy,setBusy]=useState(false)
  const [result,setResult]=useState(null)
  if(!list.data)return list.placeholder
  const {tasks,staff}=list.data
  const write=['owner','editor','hospital_director'].includes(ops.data?.role)
  const manager=!target&&['owner','hospital_director'].includes(ops.data?.role)
  const scope=tasks.filter(t=>(!manager||!person||(person==='none'?!t.staff_id:t.staff_id===person))&&
    (!target||target===t.id)&&(!priority||priority===t.priority)&&
    [t.title,t.description,t.staff_name].join(' ').toLocaleLowerCase('tr-TR').includes(search.trim().toLocaleLowerCase('tr-TR')))
  const visible=scope.filter(t=>filter==='missing'?manager&&noReceipt(t):
    (!filter || (filter==='mine'?t.mine:filter==='own'?t.authored:filter==='late'?t.overdue:filter==='open'?!closed(t):filter===t.status)))
  async function save(task,patch){
    if(busy)return
    setBusy(true);setResult(null)
    try{
      await request(task?path+'/'+task.id:path,{method:task?'PATCH':'POST',body:task?{version:task.version,...patch}:patch})
      if(!task){setTarget("");setPerson('');setForm(false);setFilter('');setSearch('');setPriority('')}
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
    save(null,{...data,parentId:data.parentId||null,dependsOn:data.dependsOn||null,repeatDays:Number(data.repeatDays)||null,staffId:data.staffId||null,dueDate:data.dueDate||null})
  }
  return <section className="ops">
    <div className="ops-bar"><h2><ListChecks size={19}/> Görevler · {visible.length}</h2>
      <button className="text-btn" onClick={()=>{list.refresh();ops.refresh()}}>Yenile</button>
      {write && <button className="primary" disabled={busy} onClick={()=>setForm(!form)}><Plus size={16}/>{form?'Vazgeç':'Yeni görev'}</button>}</div>
    {target&&<button className="outline" onClick={()=>navigate('Görev Merkezi')}>Tüm görevleri göster</button>}
    {!ops.data && ops.placeholder}
    {result && <p role={result.error?'alert':'status'}>{result.text}</p>}
    {form && write && <form className="ops-create" onSubmit={create}>
      <label>Görev başlığı<input autoFocus required pattern=".*\S.*" name="title" maxLength={160} placeholder="Yapılacak işi kısaca yazın"/></label>
      <label>Açıklama<textarea name="description" rows={2} maxLength={4000}/></label>
      <label>Öncelik<select name="priority" defaultValue="normal">{options(priorities)}</select></label>
      <label>Sorumlu personel<select name="staffId">{staffOptions(staff)}</select></label>
      <label>Son tarih<input type="date" name="dueDate"/></label>
      <label>Tekrar<select name="repeatDays"><option value="">Tek sefer</option><option value="1">Günlük</option><option value="7">Haftalık</option><option value="14">14 günde bir</option><option value="30">30 günde bir</option></select></label>
      {['parentId','dependsOn'].map(k=><label key={k}>{k==='parentId'?'Üst görev':'Önce bitmesi gereken görev'}<select name={k}><option value="">Yok</option>{tasks.filter(t=>!t.kind&&!closed(t)&&!t.parent_id&&!t.depends_on).map(t=><option key={t.id} value={t.id}>{t.title}</option>)}</select></label>)}
      <small>Tekrar için son tarih gerekir. Üst görev veya ön koşuldan yalnız birini seçin.</small>
      <button className="primary" disabled={busy}><Check size={16}/>{busy?'Kaydediliyor…':'Görevi oluştur'}</button>
    </form>}
    {manager&&tasks.length>0&&<TeamProgress tasks={tasks} scope={scope} person={person} selectPerson={setPerson} filter={filter} selectFilter={setFilter}/>}
    <div className="ops-bar"><Search size={16}/><input type="search" aria-label="Görev ara" placeholder="Görev veya sorumlu ara" value={search} onChange={e=>setSearch(e.target.value)}/>
      <select aria-label="Durum filtresi" value={filter} onChange={e=>setFilter(e.target.value)}><option value="">Tüm durumlar</option><option value="mine">Bana atananlar</option><option value="own">Oluşturduklarım</option><option value="open">Açık görevler</option><option value="late">Gecikenler</option>{manager&&<option value="missing">Onay kaydı yok</option>}{options(statuses)}</select>
      <select aria-label="Öncelik filtresi" value={priority} onChange={e=>setPriority(e.target.value)}><option value="">Tüm öncelikler</option>{options(priorities)}</select>
    </div>
    <div className="task-results"><span role="status">{visible.length} / {tasks.length} görev</span>
      {(search||priority||filter||person)&&<button className="text-btn" onClick={()=>{setSearch('');setFilter('');setPriority('');setPerson('')}}>Filtreleri temizle</button>}</div>
    {!visible.length && <p className="ops-message">{tasks.length?'Eşleşen görev yok. Filtreleri değiştirin.':write?'İlk görevinizi Yeni görev ile oluşturun.':'Bu kurumda henüz görev yok.'}</p>}
    {visible.map(t=><details open={target===t.id||undefined} key={t.id} className="ops-task">
      <summary><ChevronRight size={15}/><b>{t.title}</b><span>{t.staff_name||'Atanmamış'}{t.staff_seen_at?' · Okundu':''}</span>
        <span className={t.overdue?'ops-danger':''}>{t.overdue?'Gecikti · ':''}{t.due?.split('-').reverse().join('.')||'Tarihsiz'}</span>
        <Priority value={t.priority}/><span className={'ops-tag '+t.status}>{statuses[t.status]}</span></summary>
      <div className="ops-detail"><p>{t.description||'Açıklama eklenmedi.'}</p>
        {t.staff_seen_at&&<p>Personel okudu · {time(t.staff_seen_at)}</p>}
        {t.repeat_days&&<p>Tamamlanınca {t.repeat_days} gün sonrası için yeni görev açılır.</p>}
        {(t.parent_id||t.depends_on)&&<p>{t.parent_id?'Üst görev':'Ön koşul'} · {tasks.find(r=>r.id===(t.parent_id||t.depends_on))?.title}</p>}
        <small>Oluşturan {t.creator} · {time(t.created_at)} · Son güncelleme {time(t.updated_at)}
          {t.completed_at && ' · Tamamlayan '+t.finisher+' · '+time(t.completed_at)}</small>
        {t.staff_id&&!t.linked&&<p>Hesap eşlenmedi. Kişisel teslim bekliyor.</p>}
        <button className="text-btn" onClick={()=>navigate('Çalışma Alanı',t.id)}>{t.kind?'Kanıt ve onay':'Yorum ve geçmiş'}</button>
        {write && !t.kind && !closed(t) && <form key={t.version} className="ops-edit" onSubmit={e=>{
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
