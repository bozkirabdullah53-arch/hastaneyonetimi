import {workflows,notifyTask,assignee,history} from './workflows.js'
import { z } from 'zod'

const fields = {
  priority: z.enum(['low','normal','high','urgent']),
  staffId: z.string().uuid().nullable(),
  dueDate: z.string().date().nullable()
}
const create = z.object({
  parentId:z.string().uuid().nullable().optional(),dependsOn:z.string().uuid().nullable().optional(),
  repeatDays:z.number().int().min(1).max(365).nullable().optional(),
  ...fields, title: z.string().trim().min(1).max(160),
  description: z.string().trim().max(4000).default(''),
  priority: fields.priority.default('normal'),
  staffId: fields.staffId.default(null), dueDate: fields.dueDate.default(null)
}).strict()
const change = z.object({
  ...fields, status: z.enum(['pending','active','blocked','done','cancelled'])
}).partial().extend({version:z.number().int().positive()}).strict()
  .refine(v => Object.keys(v).length > 1)
const today = "(now() at time zone 'Europe/Istanbul')::date"
const open = "status in ('pending','active','blocked')"

export function operations(api, { pool, authenticate, withWorkspace, actorTransaction, requireUuid, isGlobalAdmin }) {
  function route(method, path, handler, write=false) {
    api.route({ method, url:'/workspaces/:workspaceId/'+path, preHandler:authenticate,
      handler:(request,reply)=>withWorkspace(request,reply,(req,res)=>
        handler(req.workspace.id,req.auth.sub,req,res),{write}) })
  }

  workflows(route,pool,actorTransaction)
  api.get('/admin/operation-notices',{preHandler:authenticate},async(req,res)=>{
    if (!await isGlobalAdmin(req.auth.sub)) return res.code(403).send({error:'global_admin_required'})
    return (await pool.query(`select w.id,w.name,n.title,n.priority,n.created_at from workspaces w
      left join operation_notices n on n.workspace_id=w.id and n.user_id is null
      order by n.created_at desc nulls last,w.name`)).rows
  })

  route('GET','operations',async(w,u,req)=>{
    const counts = await pool.query(`select count(*)::int as open_tasks,
      count(*) filter(where due_date < ${today})::int as overdue
      from operation_tasks where workspace_id=$1 and ${open}`,[w])
    const quality = await pool.query(`select count(*)::int as findings,
      (count(*) filter(where nullif(trim(f.action_text),'') is not null and not exists(select 1 from operation_cases c where c.finding_id=f.id and c.workspace_id=f.workspace_id))
      + (select count(*) from operation_cases where workspace_id=$1 and kind='quality' and stage not in ('approved','archived')))::int as actions
      from findings f join audit_runs r on r.id=f.audit_run_id and r.workspace_id=f.workspace_id
      where f.workspace_id=$1 and r.archived_at is null and f.status in ('open','action_submitted','recheck_failed')`,[w])
    const inbox = await pool.query(`select count(*)::int as unread from operation_notices n
      where workspace_id=$1 and (user_id is null or user_id=$2)
      and not exists(select from operation_reads where notice_id=n.id and user_id=$2)`,[w,u])
    return {...counts.rows[0],...quality.rows[0],...inbox.rows[0],role:req.workspace.role}
  })

  route('GET','notifications',async(w,u)=>(await pool.query(`
    select n.*,r.read_at,g.task_id from operation_notices n
    left join operation_targets g on g.notice_id=n.id and g.workspace_id=n.workspace_id
    left join operation_reads r
    on r.notice_id=n.id and r.user_id=$2 where n.workspace_id=$1
    and (n.user_id is null or n.user_id=$2) order by n.created_at desc`,[w,u])).rows)

  route('POST','notifications/:id/read',async(w,u,req,res)=>{
    requireUuid(req.params.id)
    const found = await pool.query(`select id from operation_notices where workspace_id=$1
      and id=$3 and (user_id is null or user_id=$2)`,[w,u,req.params.id])
    if(!found.rowCount) return res.code(404).send({error:'notice_not_found'})
    await pool.query('insert into operation_reads(notice_id,user_id) values($1,$2) on conflict do nothing',[req.params.id,u])
    return {ok:true}
  })

  route('GET','tasks',async(w,u,req)=>{
    const tasks = await pool.query(`select t.*,sc.parent_id,sc.depends_on,sc.repeat_days,l.user_id=$2 as mine,t.created_by=$2 as authored,k.stage,k.version as case_version,k.kind,
      (select max(r.seen_at) from operation_staff_receipts r
       join operation_staff_access a on a.user_id=r.user_id
       where r.task_id=t.id and r.task_version=t.version and a.staff_id=t.staff_id and a.workspace_id=t.workspace_id) as staff_seen_at,
      l.user_id is not null as linked,to_char(t.due_date,'YYYY-MM-DD') as due,
      (t.due_date < ${today} and t.${open}) as overdue,
      concat_ws(' ',s.first_name,s.surname) as staff_name,
      concat_ws(' ',c.first_name,c.surname) as creator,
      concat_ws(' ',d.first_name,d.surname) as finisher
      from operation_tasks t left join institution_staff s on s.id=t.staff_id and s.workspace_id=t.workspace_id
      left join operation_schedules sc on sc.task_id=t.id and sc.workspace_id=t.workspace_id
      left join operation_links l on l.workspace_id=t.workspace_id and l.staff_id=t.staff_id and s.archived_at is null
      left join operation_cases k on k.workspace_id=t.workspace_id and k.task_id=t.id
      join users c on c.id=t.created_by left join users d on d.id=t.completed_by
      where t.workspace_id=$1 order by t.updated_at desc`,[w,u])
    const staff = req.workspace.role==='viewer' ? [] : (await pool.query(`
      select id,exists(select from operation_links l join workspace_members m using(workspace_id,user_id) where l.workspace_id=$1 and l.staff_id=institution_staff.id and m.role<>'viewer') as assignable,concat_ws(' ',first_name,surname) as name,department from institution_staff
      where workspace_id=$1 and archived_at is null order by surname,first_name`,[w])).rows
    return {tasks:tasks.rows,staff}
  })

  function save(editing) {
    return async(w,u,req,res)=>{
      if(editing) requireUuid(req.params.id)
      const parsed = (editing?change:create).safeParse(req.body)
      if(!parsed.success) return res.code(400).send({error:'invalid_task'})
      const b=parsed.data
      const result=await actorTransaction(u,async db=>{
        if(b.staffId && !(await db.query('select id from institution_staff where workspace_id=$1 and id=$2 and archived_at is null for share',[w,b.staffId])).rowCount)
          return {error:'invalid_staff',code:400}
        let task,schedule
        if(!editing){
          if(b.repeatDays&&!b.dueDate)return {error:'date_required',code:400}
          if(b.parentId&&b.dependsOn)return {error:'choose_one_relation',code:400}
          const source=b.parentId||b.dependsOn
          if(source){
            const related=(await db.query("select t.status,k.kind from operation_tasks t left join operation_cases k on k.task_id=t.id where t.workspace_id=$1 and t.id=$2 for update of t",[w,source])).rows[0]
            if(!related||related.kind||['done','cancelled'].includes(related.status))return {error:'invalid_relation',code:409}
            if((await db.query("select 1 from operation_schedules where task_id=$1 and (parent_id is not null or depends_on is not null)",[source])).rowCount)return {error:'nested_relation',code:409}
          }
        }
        if(editing){
          const old=(await db.query('select * from operation_tasks where workspace_id=$1 and id=$2 for update',[w,req.params.id])).rows[0]
          if(!old) return {error:'task_not_found',code:404}
          if((await db.query('select 1 from operation_cases where task_id=$1 and workspace_id=$2',[old.id,w])).rowCount)return {error:'review_required',code:409}
          if(old.version!==b.version || ['done','cancelled'].includes(old.status)) return {error:'task_conflict',code:409}
          schedule=(await db.query('select * from operation_schedules where workspace_id=$1 and task_id=$2',[w,old.id])).rows[0]
          if(schedule?.repeat_days && b.dueDate===null)return {error:'date_required',code:400}
          if(schedule?.depends_on && ['active','done'].includes(b.status) &&
            !(await db.query("select 1 from operation_tasks where workspace_id=$1 and id=$2 and status='done'",[w,schedule.depends_on])).rowCount)return {error:'dependency_open',code:409}
          if(['done','cancelled'].includes(b.status) && (await db.query(`select 1 from operation_schedules s join operation_tasks t on t.id=s.task_id
            where t.workspace_id=$1 and (s.parent_id=$2 or (s.depends_on=$2 and $3='cancelled')) and t.status not in ('done','cancelled')`,[w,old.id,b.status])).rowCount)return {error:'children_open',code:409}
          task=(await db.query(`update operation_tasks set status=$3,priority=$4,
            staff_id=case when $5 then $6 else staff_id end,
            due_date=case when $7 then $8 else due_date end,
            completed_at=case when $3='done' then now() end,
            completed_by=case when $3='done' then $9::uuid end,
            updated_at=now(),version=version+1 where workspace_id=$1 and id=$2 returning *`,
            [w,old.id,b.status??old.status,b.priority??old.priority,'staffId' in b,b.staffId??null,'dueDate' in b,b.dueDate??null,u])).rows[0]
        } else {
          task=(await db.query(`insert into operation_tasks(workspace_id,title,description,priority,staff_id,due_date,created_by)
            values($1,$2,$3,$4,$5,$6,$7) returning *`,[w,b.title,b.description,b.priority,b.staffId,b.dueDate,u])).rows[0]
        }
        await db.query(`insert into operation_history(workspace_id,task_id,version,actor_id,snapshot)
          select workspace_id,id,version,$3,to_jsonb(t) from operation_tasks t where workspace_id=$1 and id=$2`,[w,task.id,u])
        const label=!editing?'Yeni görev':task.status==='done'?'Görev tamamlandı':task.status==='cancelled'?'Görev iptal edildi':'Görev güncellendi'
        const assigned=await assignee(db,w,task.staff_id)
        await notifyTask(db,w,task,label,assigned??(editing||task.staff_id?task.created_by:null))
        if(editing && assigned && assigned!==task.created_by)await notifyTask(db,w,task,label,task.created_by)
        if(!editing&&(b.parentId||b.dependsOn||b.repeatDays)){
          await db.query('insert into operation_schedules(workspace_id,task_id,parent_id,depends_on,repeat_days) values($1,$2,$3,$4,$5)',[w,task.id,b.parentId||null,b.dependsOn||null,b.repeatDays||null])
        }
        if(schedule?.repeat_days&&task.status==='done'){
          const next=(await db.query(`insert into operation_tasks(workspace_id,title,description,priority,staff_id,due_date,created_by)
            select workspace_id,title,description,priority,(select id from institution_staff where id=operation_tasks.staff_id and archived_at is null),due_date+$3::int,$4 from operation_tasks where workspace_id=$1 and id=$2 returning *`,[w,task.id,schedule.repeat_days,u])).rows[0]
          await db.query('insert into operation_schedules(workspace_id,task_id,repeat_days) values($1,$2,$3)',[w,next.id,schedule.repeat_days])
          await history(db,w,u,next)
          const nextRecipient=next.staff_id?await assignee(db,w,next.staff_id):null
          await notifyTask(db,w,next,'Tekrarlayan görev',nextRecipient||u)
        }
        return task
      })
      if(result.error) return res.code(result.code).send({error:result.error})
      return result
    }
  }
  route('POST','tasks',save(false),true)
  route('PATCH','tasks/:id',save(true),true)
}
