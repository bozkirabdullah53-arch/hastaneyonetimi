import {history,notifyTask} from './workflows.js'
const actionKeys=['comment','active','blocked','done']
const simpleTask=`not exists(select 1 from operation_cases c where c.task_id=t.id)
  and not exists(select 1 from operation_schedules s where s.task_id=t.id or s.parent_id=t.id or s.depends_on=t.id)`
import bcrypt from 'bcryptjs'
import { randomBytes } from 'node:crypto'

const modules = ['tasks','ack','budget','income','expense','quality']
const managerPath = '/workspaces/:workspaceId/personnel/:staffId/access'
export const staffName = value => /^p-[a-f0-9]{12}$/.test(value)

export async function staffState(db,id) {
  const result = await db.query(`select a.*,d.assignment_label,w.name as institution,
      coalesce(a.expires_at <= now(),false) as expired
    from operation_staff_access a join institution_staff s on s.id=a.staff_id and s.workspace_id=a.workspace_id and s.archived_at is null
    join institution_staff_assignments d on d.id=a.assignment_id and d.staff_id=s.id
      and d.workspace_id=s.workspace_id and d.revoked_at is null
    join workspaces w on w.id=a.workspace_id where a.user_id=$1 and not a.disabled`,[id])
  return result.rows[0]
}

export function staffRoutes(api,{pool,authenticate,withWorkspace,requireUuid,randomTemporaryPassword}){
  const manager = handler => (request,reply)=>withWorkspace(request,reply,async req=>{
    if(!['owner','hospital_director'].includes(req.workspace.role)) return reply.code(403).send({error:'director_permission_required'})
    requireUuid(req.params.staffId,'staff_id')
    reply.header('Cache-Control','no-store')
    return handler(req,reply)
  })
  api.post('/workspaces/:workspaceId/personnel/:staffId/assignments/:assignmentId/revoke',
    {preHandler:authenticate},manager(async(req,reply)=>{
      const {staffId,assignmentId}=req.params
      requireUuid(assignmentId,'assignment_id')
      const args=[req.workspace.id,staffId,assignmentId]
      const db=await pool.connect()
      try{
        await db.query('begin')
        await db.query('select id from institution_staff where workspace_id=$1 and id=$2 for update',args.slice(0,2))
        const duty=await db.query(`update institution_staff_assignments set revoked_at=now()
          where workspace_id=$1 and staff_id=$2 and id=$3 and revoked_at is null
          returning id,revoked_at`,args)
        if(!duty.rowCount){
          await db.query('rollback')
          return reply.code(409).send({error:'assignment_changed'})
        }
        const account=await db.query(`update operation_staff_access set disabled=true,
          generation=generation+1,revision=revision+1,updated_at=now(),managed_by=$4
          where workspace_id=$1 and staff_id=$2 and assignment_id=$3 and not disabled returning user_id`,
          [...args,req.auth.sub])
        if(account.rowCount){
          const uid=[account.rows[0].user_id]
          await db.query('update refresh_sessions set revoked_at=now() where user_id=$1 and revoked_at is null',uid)
          await db.query('delete from auth_challenges where user_id=$1',uid)
        }
        await db.query('commit')
        return {...duty.rows[0],accessClosed:!!account.rowCount}
      }catch(e){await db.query('rollback');throw e}finally{db.release()}
    }))
  api.post('/workspaces/:workspaceId/personnel/:staffId/archive',{preHandler:authenticate},manager(async(req,reply)=>{
    const {archived,revision}=req.body||{}
    if(typeof archived!=='boolean'||!Number.isInteger(revision))return reply.code(400).send({error:'invalid_archive'})
    const db=await pool.connect()
    const ids=[req.workspace.id,req.params.staffId]
    try{
      await db.query('begin')
      const changed=await db.query(`update institution_staff set archived_at=case when $3 then now() else null end,
        archive_revision=archive_revision+1,archive_changed_by=$4,updated_at=now()
        where workspace_id=$1 and id=$2 and archive_revision=$5 and (archived_at is null)=$3
        returning id,archived_at,archive_revision`,[...ids,archived,req.auth.sub,revision])
      if(!changed.rowCount){
        await db.query('rollback')
        return reply.code(409).send({error:'staff_changed'})
      }
      if(archived){
        await db.query('update institution_staff_assignments set revoked_at=now() where workspace_id=$1 and staff_id=$2 and revoked_at is null',ids)
        const account=await db.query(`update operation_staff_access set disabled=true,generation=generation+1,
          revision=revision+1,updated_at=now(),managed_by=$3 where workspace_id=$1 and staff_id=$2 returning user_id`,[...ids,req.auth.sub])
        if(account.rowCount){
          const uid=[account.rows[0].user_id]
          await db.query('update refresh_sessions set revoked_at=now() where user_id=$1 and revoked_at is null',uid)
          await db.query('delete from auth_challenges where user_id=$1',uid)
        }
      }
      await db.query('commit')
      return changed.rows[0]
    }catch(e){await db.query('rollback');throw e}finally{db.release()}
  }))
  api.get(managerPath,{preHandler:authenticate},manager(async req=>{
    const result=await pool.query(`select a.assignment_id,a.task_actions,a.permissions,a.disabled,a.revision,u.email as username
      from operation_staff_access a join users u on u.id=a.user_id where a.workspace_id=$1 and a.staff_id=$2`,
      [req.workspace.id,req.params.staffId])
    return {...result.rows[0],actionKeys}
  }))
  api.post(managerPath,{preHandler:authenticate},manager(async (req,reply)=>{
    const {action,assignmentId,permissions,revision,taskActions}=req.body||{}
    const w=req.workspace.id, s=req.params.staffId, actor=req.auth.sub
    if(!['create','update','rotate','disable'].includes(action))return reply.code(400).send({error:'invalid_action'})
    if(action!=='disable'){
      if(taskActions!==undefined&&(!Array.isArray(taskActions)||taskActions.length>actionKeys.length||
        !taskActions.every(k=>actionKeys.includes(k))||taskActions.length&&!permissions?.includes?.('tasks')))
        return reply.code(400).send({error:'invalid_permissions'})
      requireUuid(assignmentId,'assignment_id')
      if(!Array.isArray(permissions)||!permissions.length||permissions.length>modules.length||
        permissions.includes('ack')&&!permissions.includes('tasks')||!permissions.every(v=>modules.includes(v)))return reply.code(400).send({error:'invalid_permissions'})
    }
    const db=await pool.connect()
    const reject=async(status,error)=>{await db.query('rollback');return reply.code(status).send({error})}
    try{
      await db.query('begin')
      const person=(await db.query('select first_name,surname from institution_staff where id=$1 and workspace_id=$2 and archived_at is null for update',[s,w])).rows[0]
      if(!person)return await reject(404,'staff_not_found')
      const old=(await db.query(`select a.*,u.email from operation_staff_access a join users u on a.user_id=u.id
        where a.staff_id=$1 and a.workspace_id=$2 for update`,[s,w])).rows[0]
      if(action==='create'?old:!old||revision!==old.revision||old.disabled&&action!=='rotate')
        return await reject(409,'access_changed')
      if(action!=='disable'&&!(await db.query('select id from institution_staff_assignments where id=$1 and staff_id=$2 and workspace_id=$3 and revoked_at is null for share',[assignmentId,s,w])).rowCount)
        return await reject(400,'invalid_assignment')
      if(old?.task_actions.length&&action!=='disable'&&taskActions===undefined)
        return await reject(409,'access_changed')
      const username=old?.email||'p-'+randomBytes(6).toString('hex')
      const password=['create','rotate'].includes(action)?randomTemporaryPassword():undefined
      const hash=password?await bcrypt.hash(password,12):null
      if(!old){
        const user=(await db.query(`insert into users(email,first_name,surname,password_hash,status,email_verified_at,reviewed_by,reviewed_at)
          values($1,left($2,80),$3,$4,'approved',now(),$5,now()) returning id`,[username,person.first_name,person.surname,hash,actor])).rows[0]
        await db.query(`insert into operation_staff_access(staff_id,workspace_id,user_id,assignment_id,permissions,managed_by,task_actions,expires_at)
          values($1,$2,$3,$4,$5,$6,$7,now()+interval '24 hours')`,[s,w,user.id,assignmentId,permissions,actor,taskActions||[]])
      }else{
        const invalidate=action!=='update'
        await db.query(`update operation_staff_access set assignment_id=$2,permissions=$3,disabled=$4,managed_by=$5,task_actions=$7,
          generation=generation+case when $4 or $6 then 1 else 0 end,updated_at=now(),revision=revision+1,expires_at=case when $6 then now()+interval '24 hours' else expires_at end
          where staff_id=$1`,[s,action==='disable'?old.assignment_id:assignmentId,action==='disable'?old.permissions:permissions,action==='disable',actor,!!password,action==='disable'?old.task_actions:taskActions||[]])
        if(invalidate){
          if(hash)await db.query(`update users set password_hash=$1,failed_login_count=0,locked_until=null,totp_secret_pending_ciphertext=null where id=$2`,[hash,old.user_id])
          await db.query('delete from auth_challenges where user_id=$1',[old.user_id])
          await db.query('update refresh_sessions set revoked_at=now() where user_id=$1 and revoked_at is null',[old.user_id])
        }
      }
      await db.query('commit')
      return {username,password,disabled:action==='disable',revision:(old?.revision||0)+1}
    }catch(e){await db.query('rollback');throw e}finally{db.release()}
  }))
  api.post('/staff/password',{preHandler:authenticate},async(req,reply)=>{
    const a=req.staff
    const {current,password}=req.body||{}
    if(!a?.expires_at||typeof current!=='string'||typeof password!=='string'||password.length<12||Buffer.byteLength(password)>72)
      return reply.code(400).send({error:'invalid_password_change'})
    const hash=(await pool.query('select password_hash from users where id=$1',[a.user_id])).rows[0].password_hash
    if(!(await bcrypt.compare(current,hash))||await bcrypt.compare(password,hash))return reply.code(400).send({error:'invalid_password_change'})
    const result=await pool.query(`with changed as (
      update operation_staff_access set expires_at=null,revision=revision+1 where user_id=$1 and revision=$2 and expires_at>now() and not disabled returning user_id
    ) update users set password_hash=$3 where id in (select user_id from changed) returning id`,[a.user_id,a.revision,await bcrypt.hash(password,12)])
    if(!result.rowCount)return reply.code(409).send({error:'access_changed'})
    return {ok:true}
  })
  api.post('/staff/action',{preHandler:authenticate},async(req,reply)=>{
    const a=req.staff
    const {id,version,event,note}=req.body||{}
    if(!a||a.expires_at||!a.permissions.includes('tasks')||!actionKeys.includes(event)||!a.task_actions.includes(event))
      return reply.code(403).send({error:'staff_access_limited'})
    requireUuid(id,'task_id')
    if(!Number.isInteger(version)||typeof note!=='string'||note.trim().length<3||note.trim().length>500)
      return reply.code(400).send({error:'invalid_action'})
    const db=await pool.connect()
    const conflict=async()=>{await db.query('rollback');return reply.code(409).send({error:'task_changed'})}
    try{
      await db.query('begin')
      const w=a.workspace_id,u=a.user_id
      const access=await db.query(`select 1 from operation_staff_access a join institution_staff_assignments d
        on d.id=a.assignment_id and d.staff_id=a.staff_id and d.workspace_id=a.workspace_id
        where a.user_id=$1 and a.workspace_id=$2 and a.revision=$3 and d.revoked_at is null
        and not a.disabled and a.expires_at is null and $4=any(a.task_actions) for share of a,d`,[u,w,a.revision,event])
      if(!access.rowCount)return await conflict()
      const t=(await db.query(`select * from operation_tasks where id=$1 and staff_id=$2 and workspace_id=$3
        and version=$4 and status not in ('done','cancelled') for update`,[id,a.staff_id,w,version])).rows[0]
      if(!t)return await conflict()
      if(event!=='comment'){
        if(t.status===event||!(await db.query(`select 1 from operation_tasks t where t.id=$1 and ${simpleTask}`,[id])).rowCount)
          return await conflict()
        await db.query(`update operation_tasks set status=$2,updated_at=now(),version=version+1,
          completed_at=case when $2='done' then now() end,completed_by=case when $2='done' then $3::uuid end
          where id=$1 and workspace_id=$4`,[id,event,u,w])
        await history(db,w,u,t)
      }
      await db.query(`insert into operation_steps(workspace_id,task_id,actor,event,note) values($1,$2,$3,'comment',$4)`,[w,id,u,note.trim()])
      await notifyTask(db,w,t,event==='comment'?'Personel notu':'Personel görev durumunu güncelledi',t.created_by)
      await db.query('commit')
      return {ok:true}
    }catch(e){await db.query('rollback');throw e}finally{db.release()}
  })
  api.post('/staff/seen',{preHandler:authenticate},async(req,reply)=>{
    const a=req.staff
    if(!a||a.expires_at||!a.permissions.includes('tasks')||!a.permissions.includes('ack'))
      return reply.code(403).send({error:'staff_access_limited'})
    requireUuid(req.body?.id,'task_id')
    const result=await pool.query(`insert into operation_staff_receipts(user_id,task_id,task_version)
      select a.user_id,t.id,t.version from operation_staff_access a join operation_tasks t
      on t.workspace_id=a.workspace_id and t.staff_id=a.staff_id
      where a.user_id=$1 and a.revision=$2 and t.id=$3 and t.version=$4 and not a.disabled
      on conflict do nothing returning task_id`,[a.user_id,a.revision,req.body.id,req.body.version])
    if(!result.rowCount)return reply.code(409).send({error:'task_changed'})
    return {ok:true}
  })
  api.get('/staff/home',{preHandler:authenticate},async(req,reply)=>{
    const a=req.staff
    if(!a)return reply.code(403).send({error:'staff_only'})
    reply.header('Cache-Control','no-store')
    const data={institution:a.institution,duty:a.assignment_label,change:!!a.expires_at}
    if(data.change)return data
    const rows=async(sql,...args)=>(await pool.query(sql,[a.workspace_id,...args])).rows
    if(a.permissions.includes('tasks')){
      data.canMark=a.permissions.includes('ack')
      data.taskActions=a.task_actions
      data.tasks=await rows(`select t.id,t.version,t.title,t.status,${simpleTask} as simple,to_char(t.due_date,'DD.MM.YYYY') as due,
        exists(select 1 from operation_staff_receipts r where r.user_id=$3 and r.task_id=t.id and r.task_version=t.version) as seen
        from operation_tasks t where t.workspace_id=$1 and t.staff_id=$2 order by t.due_date nulls last`,a.staff_id,a.user_id)
    }
    if(a.permissions.includes('budget'))data.budget=await rows(`select to_char(period_month,'YYYY-MM') as period,category,sum(amount) as amount from budgets where workspace_id=$1 and archived_at is null group by 1,2 order by 1 desc`)
    for(const key of ['income','expense'])if(a.permissions.includes(key))data[key]=await rows(`select to_char(period_month,'YYYY-MM') as period,category,sum(amount) as amount from financial_records where workspace_id=$1 and event_type=$2 and voided_at is null group by 1,2 order by 1 desc`,key==='income'?'Gelir':'Gider')
    if(a.permissions.includes('quality'))data.quality=await rows(`select department,scope,status from audit_runs where workspace_id=$1 and archived_at is null order by created_at desc`)
    return data
  })
}
