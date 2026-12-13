import {z} from 'zod'
const uuid=z.string().uuid()
const text=z.string().trim().min(1).max(500)
const details={
 quality:{cause:text},document:{reference:text},risk:{probability:z.number().int().min(1).max(5),impact:z.number().int().min(1).max(5)},
 contract:{vendor:text,amount:z.number().nonnegative()},maintenance:{equipment:text},training:{subject:text},
 meeting:{decision:text},purchase:{amount:z.number().positive()},asset:{serial:text},survey:{question:text},
 goal:{target:z.number(),actual:z.number()},approval:{subject:text}
}
const schema=z.object({kind:z.enum(Object.keys(details)),title:text.max(160),description:z.string().max(3000),
 staffId:uuid,dueDate:z.string().date(),findingId:uuid.nullable(),previousId:uuid.nullable(),details:z.record(z.string(),z.unknown())}).strict()
const manager=req=>['owner','hospital_director'].includes(req.workspace.role)
const fail=(code=400)=>({error:'workflow_request',code})

export async function notifyTask(db,w,t,label,recipient){
  await db.query(`with notice as (
    insert into operation_notices(workspace_id,user_id,kind,title,description,priority,page)
    values($1,$2,'task',$3,$4,$5,'Görev Merkezi') returning id)
    insert into operation_targets(notice_id,workspace_id,task_id) select id,$1,$6 from notice`,[w,recipient,label,t.title,t.priority,t.id])
}
export async function assignee(db,w,staff){
  return (await db.query(`select l.user_id from operation_links l join workspace_members m using(workspace_id,user_id)
    join institution_staff s on s.workspace_id=l.workspace_id and s.id=l.staff_id and s.archived_at is null
    join users u on u.id=l.user_id where l.workspace_id=$1 and l.staff_id=$2 and u.status='approved'`,[w,staff])).rows[0]?.user_id
}
export async function history(db,w,u,t){
  await db.query(`insert into operation_history(workspace_id,task_id,version,actor_id,snapshot)
    select workspace_id,id,version,$3,to_jsonb(t) from operation_tasks t where workspace_id=$1 and id=$2`,[w,t.id,u])
}
export function workflows(route,pool,transaction){
  route('GET','hub',async(w,u,req)=>{
    const rows=async sql=>(await pool.query(sql,[w])).rows
    const members=manager(req)?await rows(`select m.user_id,concat_ws(' ',u.first_name,u.surname) as name,u.email,l.staff_id
      from workspace_members m join users u on u.id=m.user_id left join operation_links l using(workspace_id,user_id)
      where m.workspace_id=$1 and u.status='approved' order by name`):[]
    const findings=await rows(`select f.id,f.finding_text,f.source_question_id,r.department,f.status,f.owner_label,
      to_char(f.recheck_due_date,'YYYY-MM-DD') as recheck_due from findings f join audit_runs r on r.id=f.audit_run_id and r.workspace_id=f.workspace_id
      where f.workspace_id=$1 and f.status<>'closed' and r.archived_at is null`)
    const cases=await rows(`select c.*,f.finding_text,
      (select count(*)::int from operation_steps s where s.task_id=c.task_id and s.workspace_id=c.workspace_id and s.event in ('read','attend','respond')) as replies
      from operation_cases c left join findings f on f.id=c.finding_id and f.workspace_id=c.workspace_id where c.workspace_id=$1`)
    return {members,findings,cases,manager:manager(req),role:req.workspace.role,user:u}
  })
  function post(path,validator,handler){
    route('POST',path,async(w,u,req,res)=>{
      const body=validator.safeParse(req.body)
      if(!body.success)return res.code(400).send(fail())
      const out=await transaction(u,db=>handler(db,w,u,req,body.data))
      if(out.error)return res.code(out.code).send(out)
      return out
    },true)
  }
  post('links',z.object({staffId:uuid,userId:uuid}).strict(),async(db,w,u,req,b)=>{
    if(!manager(req))return fail(403)
    const link=await db.query(`insert into operation_links(workspace_id,staff_id,user_id,linked_by)
      select s.workspace_id,s.id,m.user_id,$4 from institution_staff s join workspace_members m using(workspace_id)
      join users a on a.id=m.user_id where s.workspace_id=$1 and s.id=$2 and s.archived_at is null and m.user_id=$3 and a.status='approved'
      on conflict do nothing returning staff_id`,[w,b.staffId,b.userId,u])
    if(!link.rowCount)return fail(409)
    const open=await db.query("select * from operation_tasks where workspace_id=$1 and staff_id=$2 and status in ('pending','active','blocked')",[w,b.staffId])
    for(const t of open.rows)await notifyTask(db,w,t,'Size atanan görev',b.userId)
    return {ok:true}
  })
  post('cases',schema,async(db,w,u,req,b)=>{
    const data=z.object(details[b.kind]).strict().safeParse(b.details)
    if(!data.success || (b.kind==='quality')!==!!b.findingId)return fail()
    if(!(await db.query('select id from institution_staff where workspace_id=$1 and id=$2 and archived_at is null for share',[w,b.staffId])).rowCount)return fail(409)
    const user=await assignee(db,w,b.staffId)
    if(!user || !(await db.query("select 1 from workspace_members where workspace_id=$1 and user_id=$2 and role<>'viewer'",[w,user])).rowCount)return fail(409)
    if(!(await db.query("select 1 from workspace_members m join users u on u.id=m.user_id where u.status='approved' and m.workspace_id=$1 and m.user_id<>$2 and m.role in ('owner','hospital_director')",[w,user])).rowCount)return fail(409)
    if(b.findingId && !(await db.query(`select f.id from findings f join audit_runs r on r.id=f.audit_run_id and r.workspace_id=f.workspace_id
      where f.id=$1 and f.workspace_id=$2 and f.status<>'closed' and r.archived_at is null for update of f`,[b.findingId,w])).rowCount)return fail(404)
    if(b.previousId&&b.kind!=='document')return fail()
    if(b.previousId){
      const prior=(await db.query("select * from operation_cases where workspace_id=$1 and task_id=$2 and kind=$3 and stage='approved' for update",[w,b.previousId,b.kind])).rows[0]
      if(!prior || (await db.query('select 1 from operation_cases where previous_id=$1',[b.previousId])).rowCount)return fail(409)
    }
    const t=(await db.query(`insert into operation_tasks(workspace_id,title,description,priority,staff_id,due_date,created_by)
      values($1,$2,$3,$4,$5,$6,$7) returning *`,[w,b.title,b.description,b.kind==='risk' && data.data.impact*data.data.probability>=15?'urgent':'normal',b.staffId,b.dueDate,u])).rows[0]
    await db.query('insert into operation_cases(workspace_id,task_id,kind,finding_id,previous_id,details) values($1,$2,$3,$4,$5,$6)',[w,t.id,b.kind,b.findingId,b.previousId,data.data])
    await history(db,w,u,t)
    await notifyTask(db,w,t,'Yeni çalışma',user)
    return t
  })
  route('GET','tasks/:id/timeline',async(w,u,req,res)=>{
    if(!uuid.safeParse(req.params.id).success)return res.code(400).send(fail())
    return (await pool.query(`select a.*,concat_ws(' ',p.first_name,p.surname) as name from (
      select actor,recorded_at,event,note from operation_steps where workspace_id=$1 and task_id=$2
      union all select actor_id,created_at,'status',snapshot->>'status' from operation_history where workspace_id=$1 and task_id=$2
      ) a join users p on p.id=a.actor order by recorded_at`,[w,req.params.id])).rows
  })
  post('steps',z.object({taskId:uuid,event:z.enum(['comment','submit','approve','return','archive','read','attend','respond']),version:z.number().int(),note:text.min(3)}).strict(),async(db,w,u,req,b)=>{
    const t=(await db.query('select * from operation_tasks where workspace_id=$1 and id=$2 for update',[w,b.taskId])).rows[0]
    if(!t)return fail(404)
    const c=(await db.query('select * from operation_cases where workspace_id=$1 and task_id=$2 for update',[w,t.id])).rows[0]
    const recipient=await assignee(db,w,t.staff_id)
    if(['read','attend','respond'].includes(b.event)){
      if(!c || c.stage!=='approved' || ({read:'document',attend:'training',respond:'survey'})[b.event]!==c.kind)return fail(409)
      if((await db.query("select 1 from operation_steps where workspace_id=$1 and task_id=$2 and actor=$3 and event=$4",[w,t.id,u,b.event])).rowCount)return fail(409)
    }else if(b.event!=='comment'){
      if(!c || c.version!==b.version)return fail(409)
      const next={submit:'review',approve:'approved',return:'returned',archive:'archived'}[b.event]
      if(b.event==='submit'){
        if(u!==recipient)return fail(403)
        if(!['working','returned'].includes(c.stage))return fail(409)
      }else{
        if(!manager(req) || (b.event!=='archive' && u===recipient))return fail(403)
        if(c.stage!==(b.event==='archive'?'approved':'review'))return fail(409)
      }
      await db.query('update operation_cases set stage=$1,version=version+1 where task_id=$2 and workspace_id=$3',[next,t.id,w])
      if(next==='approved'){
        await db.query("update operation_tasks set status='done',completed_at=now(),completed_by=$3,updated_at=now(),version=version+1 where workspace_id=$1 and id=$2",[w,t.id,u])
        await history(db,w,u,t)
      }
      if(next==='review'){
        const reviewers=await db.query("select user_id from workspace_members where workspace_id=$1 and role in ('owner','hospital_director') and user_id<>$2",[w,u])
        for(const r of reviewers.rows)await notifyTask(db,w,t,'Onay bekliyor',r.user_id)
      }else if(recipient)await notifyTask(db,w,t,({returned:'İade edildi',approved:'Onaylandı',archived:'Arşivlendi'})[next],recipient)
    }
    await db.query('insert into operation_steps(workspace_id,task_id,actor,event,note) values($1,$2,$3,$4,$5)',[w,t.id,u,b.event,b.note])
    return {ok:true}
  })
}
