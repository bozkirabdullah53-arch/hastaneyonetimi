import React,{useState,useEffect} from 'react'
import {request,messageFor,assignStaffDuty} from '../lib/private-api'
import './access.css'

const labels={tasks:'Kendisine atanan işler',budget:'Bütçe özeti',income:'Gelir özeti',expense:'Gider özeti',quality:'Denetim listesi'}
const states={pending:'Bekliyor',active:'Devam ediyor',blocked:'Engellendi',done:'Tamamlandı',cancelled:'İptal edildi',closed:'Kapandı',in_progress:'Sürüyor'}

const actionTitles={comment:'Not ekle',active:'İşe başla',blocked:'Engel bildir',done:'Tamamla'}
export function AccessDialog({workspaceId,person,duties,setDuties,close}){
  const path='/workspaces/'+workspaceId+'/personnel/'+person.id+'/access'
  const [taskActions,setActions]=useState([])
  const [duty,setDuty]=useState('')
  const [newDuty,showDuty]=useState(false)
  const [account,setAccount]=useState(null)
  const [assignmentId,choose]=useState('')
  const [permissions,allow]=useState([])
  const [busy,setBusy]=useState(false)
  const [error,fail]=useState('')
  const [confirm,ask]=useState('')
  useEffect(()=>{
    let active=true
    request(path).then(data=>{
      if(!active)return
      setAccount(data)
      if(data.assignment_id&&!duties.some(d=>d.id===data.assignment_id)){
        choose('');allow([]);setActions([]);return
      }
      setActions(data.task_actions||[])
      choose(data.assignment_id|| (duties.length===1?duties[0].id:''))
      allow(data.permissions||[])
    }).catch(()=>{if(active)fail('Hesap bilgileri alınamadı. Lütfen yeniden açın.')})
    return ()=>{active=false}
  },[path])
  useEffect(()=>{
    if(!assignmentId&&duties.length===1&&!duty.trim())choose(duties[0].id)
  },[duties,assignmentId,duty])
  async function addDuty(e){
    e.preventDefault()
    if(busy||duty.trim().length<2)return
    setBusy(true);fail('')
    try{
      const existing=duties.find(d=>d.assignment_label.toLocaleLowerCase('tr')===duty.trim().toLocaleLowerCase('tr'))
      const item=existing||await assignStaffDuty(workspaceId,person.id,'custom',duty.trim())
      if(!existing)setDuties(prev=>[...prev.filter(x=>x.id!==item.id),item])
      choose(item.id);showDuty(false);setDuty('')
    }catch(e){fail(messageFor(e))}finally{setBusy(false)}
  }
  async function save(action){
    setBusy(true);fail('')
    try{
      const updated=await request(path,{method:'POST',body:{assignmentId,permissions,taskActions:permissions.includes('tasks')?taskActions:[],action,revision:account.revision}})
      setAccount({...updated,saved:true})
    }catch(e){fail(e.status===409?'Bilgiler değişti. Pencereyi kapatıp yeniden açın.':messageFor(e))}
    finally{setBusy(false);ask('')}
  }
  const valid=!newDuty&&permissions.length>0&&duties.some(d=>d.id===assignmentId)
  return <div className="modal-backdrop"><section className="staff-detail-modal access-card" role="dialog" aria-modal="true" aria-label="Personel hesabı">
    <p className="eyebrow">PERSONEL HESABI</p>
    <h2>{person.first_name} {person.surname}</h2>
    {error&&<p role="alert">{error}</p>}
    {account?.saved ? <div role="status">
      {account.password?<><p>Parola yalnızca bu ekranda gösterilir. Bilgileri personele güvenli şekilde iletin.</p>
        <dl><dt>Kullanıcı adı</dt><dd>{account.username}</dd><dt>Geçici parola · 24 saat</dt><dd>{account.password}</dd></dl>
        <p>İlk girişte iki adımlı doğrulama ve parola değişimi gerekir.</p></>:account.disabled?'Erişim kapatıldı.':'İzinler güncellendi.'}
    </div>:account?<>{account.username&&<b>{account.username} · {account.disabled?'Kapalı':'Açık'}</b>}
      {duties.length>0&&<label>Görev<select disabled={busy||!!confirm} value={assignmentId} onChange={e=>choose(e.target.value)}>
        <option value="">Görev seçin</option>{duties.map(d=><option key={d.id} value={d.id}>{d.assignment_label}</option>)}
      </select></label>}
      {(!duties.length||newDuty||duty)&&!confirm?<form onSubmit={addDuty} className="inline-duty">
        <label>Yeni görev tanımı<input required maxLength={100} placeholder="Örn. İdari işler sorumlusu" disabled={busy} value={duty} onChange={e=>{setDuty(e.target.value);showDuty(true)}}/></label>
        <button disabled={busy||duty.trim().length<2} className="outline">Görevi kaydet ve seç</button>
        {duties.length>0&&<button type="button" className="text-btn" disabled={busy} onClick={()=>{showDuty(false);setDuty('')}}>Vazgeç</button>}
      </form>:!confirm&&<button className="text-btn" disabled={busy} onClick={()=>showDuty(true)}>+ Yeni görev tanımla</button>}
      <fieldset disabled={busy||!!confirm}><legend>Görev alanı ve görüntüleme izinleri</legend>
        <small>Görevler yalnızca bu personele aittir. Diğer özetler kurum genelini gösterir. Görev adı tek başına yetki vermez.</small>
        {Object.entries(labels).map(([key,label])=><label key={key}><input type="checkbox" checked={permissions.includes(key)} onChange={e=>{if(key==='tasks'&&!e.target.checked)setActions([]);allow(e.target.checked?[...permissions,key]:permissions.filter(k=>k!==key&&!(key==='tasks'&&k==='ack')))}}/>{label}</label>)}
        {permissions.includes('tasks')&&<label><input type="checkbox" checked={permissions.includes('ack')} onChange={e=>allow(e.target.checked?[...permissions,'ack']:permissions.filter(k=>k!=='ack'))}/>Görevi okuduğunu bildirme</label>}
      </fieldset>
      {permissions.includes('tasks')&&account.actionKeys&&<fieldset disabled={busy||!!confirm}><legend>İşlem izinleri</legend>
        <small>Seçim yapmazsanız görevler yalnızca görüntülenir. Durum değişiklikleri bağımsız görevlerle sınırlıdır.</small>
        {account.actionKeys.map(k=><label key={k}><input type="checkbox" checked={taskActions.includes(k)} onChange={e=>setActions(e.target.checked?[...taskActions,k]:taskActions.filter(x=>x!==k))}/>{actionTitles[k]}</label>)}
      </fieldset>}
      {!valid&&!confirm&&<p role="status">{newDuty||!duties.length?'Önce görev tanımını kaydedin.':!assignmentId?'Bir görev seçin.':'En az bir görüntüleme izni seçin.'}</p>}
      {confirm?<><p>{confirm==='rotate'?'Önceki parola ve oturumlar geçersiz olacak. Yeni parola oluşturulsun mu?':'Personelin erişimi kapatılsın mı?'}</p>
        <button className="primary" disabled={busy||confirm==='rotate'&&!valid} onClick={()=>save(confirm)}>Onayla</button>
        <button className="outline" disabled={busy} onClick={()=>ask('')}>Vazgeç</button></>:
        !account.username?<button disabled={busy||!valid} className="primary" onClick={()=>save('create')}>Kullanıcı adı ve parola oluştur</button>:
        <div className="detail-actions">
          {!account.disabled&&<button disabled={busy||!valid} className="primary" onClick={()=>save('update')}>İzinleri kaydet</button>}
          <button className="outline" disabled={busy||!valid} onClick={()=>ask('rotate')}>{account.disabled?'Yeni parolayla aç':'Parolayı yenile'}</button>
          {!account.disabled&&<button className="outline" disabled={busy} onClick={()=>ask('disable')}>Erişimi kapat</button>}
        </div>}
    </>:!error&&'Yükleniyor…'}
    <button className="text-btn" disabled={busy} onClick={close}>Kapat</button>
  </section></div>
}

function TaskActions({task,actions,busy,perform}){
  const [event,select]=useState('')
  const [note,write]=useState('')
  const allowed=actions.filter(k=>k==='comment'||(task.simple&&task.status!==k))
  if(!allowed.length||['done','cancelled'].includes(task.status))return null
  return <div className="task-actions">
    {allowed.map(k=><button key={k} disabled={busy} className="outline" aria-pressed={event===k} onClick={()=>select(k)}>{actionTitles[k]}</button>)}
    {allowed.includes(event)&&<form onSubmit={async e=>{
      e.preventDefault()
      if(await perform(task,event,note)){write('');select('')}
    }}>
      <label>İşlem notu<textarea required minLength={3} maxLength={500} disabled={busy} value={note} onChange={e=>write(e.target.value)}/></label>
      <button disabled={busy||note.trim().length<3} className="primary">{actionTitles[event]} · Onayla</button>
      <button type="button" disabled={busy} className="text-btn" onClick={()=>{select('');write('')}}>Vazgeç</button>
    </form>}
  </div>
}

function TaskList({tasks,canMark,busy,mark,actions,perform}){
  const [query,setQuery]=useState('')
  const [filter,setFilter]=useState('all')
  const term=query.trim().toLocaleLowerCase('tr')
  const matches=tasks.filter(t=>t.title.toLocaleLowerCase('tr').includes(term))
  const groups=[
    ['all','Tümü',matches],
    ['open','Açık',matches.filter(t=>!['done','cancelled'].includes(t.status))],
    ['done','Tamamlanan',matches.filter(t=>t.status==='done')],
    ['cancelled','İptal edilen',matches.filter(t=>t.status==='cancelled')]
  ]
  if(canMark)groups.splice(1,0,['new','Okunmamış',matches.filter(t=>!t.seen)])
  const rows=(groups.find(([id])=>id===filter)||groups[0])[2]
  return <section className="panel staff-tasks">
    <h2>Görevlerim</h2>
    {!tasks.length?<p>Henüz size atanmış bir görev yok.</p>:<>
      <input type="search" aria-label="Görev ara" placeholder="Görev adında ara" value={query} onChange={e=>setQuery(e.target.value)}/>
      <div role="group" aria-label="Görev filtreleri">
        {groups.map(([id,label,list])=><button key={id} className="outline" aria-pressed={filter===id} onClick={()=>setFilter(id)}>{label} ({list.length})</button>)}
      </div>
      <p role="status">{rows.length?rows.length+' görev gösteriliyor':'Eşleşen görev yok.'}</p>
      {!rows.length&&<button className="text-btn" onClick={()=>{setQuery('');setFilter('all')}}>Filtreleri temizle</button>}
      {rows.map(t=><div className="staff-line" key={t.id}>
        <div><b>{t.title}</b><small>{t.due?'Son tarih '+t.due:'Tarih belirlenmedi'}</small></div>
        <strong>{states[t.status]||t.status}</strong>
        {canMark&&(t.seen?<span>Okundu</span>:<button disabled={busy} className="outline" onClick={()=>mark(t)}>Okudum</button>)}
        <TaskActions task={t} actions={actions} busy={busy} perform={perform}/>
      </div>)}
    </>}
  </section>
}

export function StaffHome({onSignOut}){
  const [data,setData]=useState(null)
  const [error,fail]=useState('')
  const [busy,setBusy]=useState(false)
  async function load(){
    fail('');setBusy(true)
    try{setData(await request('/staff/home'))}catch(e){setData(null);fail(messageFor(e))}finally{setBusy(false)}
  }
  useEffect(()=>{load()},[])
  const [notice,report]=useState('')
  async function perform(task,event,note){
    if(busy)return false
    setBusy(true);report('');fail('')
    try{
      await request('/staff/action',{method:'POST',body:{id:task.id,version:task.version,event,note}})
      report('İşlem kaydedildi.');await load();return true
    }catch(e){
      if([403,409].includes(e.status))setData(null)
      fail('İşlem doğrulanamadı. Yeniden denemeden önce listeyi ve yetkilerinizi kontrol edin.')
      return false
    }finally{setBusy(false)}
  }
  async function mark(task){
    setBusy(true)
    try{await request('/staff/seen',{method:'POST',body:{id:task.id,version:task.version}});await load()}
    catch{setData(null);fail('Görev güncellenmiş olabilir. Listeyi yenileyin.')}
    finally{setBusy(false)}
  }
  async function change(e){
    e.preventDefault()
    const {current,password,repeat}=Object.fromEntries(new FormData(e.currentTarget))
    if(password!==repeat||password===current)return fail('Yeni parolalar eşleşmeli ve geçici paroladan farklı olmalı.')
    setBusy(true)
    try{await request('/staff/password',{method:'POST',body:{current,password}});await load()}
    catch(e){fail(messageFor(e))}finally{setBusy(false)}
  }
  return <main className="staff-home">
    <header><b>Personel çalışma alanı</b><button className="outline" onClick={onSignOut}>Çıkış yap</button></header>
    {error&&<p role="alert">{error}</p>}
    {notice&&<p role="status">{notice}</p>}
    {!data&&<button className="outline" disabled={busy} onClick={load}>Yenile</button>}
    {data&&<><p className="eyebrow">{data.institution}</p><h1>{data.duty}</h1>
      {data.change?<form className="panel access-card" onSubmit={change}>
        <h2>Kendi parolanızı belirleyin</h2>
        {[['current','Geçici parola'],['password','Yeni parola · en az 12 karakter'],['repeat','Yeni parola tekrar']].map(([key,label])=>
          <label key={key}>{label}<input type="password" name={key} autoComplete={key==='current'?'current-password':'new-password'} required minLength={12}/></label>)}
        <button disabled={busy} className="primary">Parolayı değiştir</button>
      </form>:<>
        <button className="outline" disabled={busy} onClick={load}>Yenile</button>
        {data.tasks&&<TaskList tasks={data.tasks} canMark={data.canMark} busy={busy} mark={mark} actions={data.taskActions||[]} perform={perform}/> }
        {Object.keys(labels).filter(key=>key!=='tasks'&&data[key]).map(key=><section className="panel" key={key}>
          <h2>{labels[key]}</h2>
          {!data[key].length&&<p>Henüz kayıt yok.</p>}
          {data[key].map((r,i)=><div key={i} className="staff-line">
            <b>{r.title||r.department||r.category}</b><span>{r.due||r.scope||r.period}</span>
            <strong>{r.status?states[r.status]||r.status:Number(r.amount).toLocaleString('tr-TR',{style:'currency',currency:'TRY'})}</strong>
          </div>)}
        </section>)}
      </>}
    </>}
  </main>
}
