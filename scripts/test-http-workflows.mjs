import {model} from '../src/lib/planning.js'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import bcrypt from 'bcryptjs'
import { generateSync } from 'otplib'
import { createApp } from '../server/index.js'
import { parseCsv, parseMoney } from '../src/lib/csv.js'
import { auditSummary, questionsForRun } from '../src/lib/audit-model.js'

process.env.SMTP_HOST = ''
const upgradeMode = process.argv.includes('--upgrade')
process.env.DATABASE_URL = 'postgres://test:test@localhost/test'
process.env.ACCESS_TOKEN_SECRET = 'test-only-access-secret-'.repeat(4)
process.env.TOTP_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64')
process.env.WEB_ORIGIN = 'https://hospital.example.test'
process.env.GLOBAL_ADMIN_EMAIL = 'abdullahbozkir@gmail.com'
const db = new PGlite()
const query = (sql, params) => db.query(sql, params)
const pool = { query, connect: async () => ({ query, release() {} }), end: async () => {} }
let app
let checks = 0
const check = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks++; console.log(`PASS ${label}`) }
const ids = ['10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000004']
const password = 'TestPassword!2026-Only'
try {
  const migrationDir = new URL('../backend/migrations/', import.meta.url)
  const migrations = (await readdir(migrationDir)).filter(f => f.endsWith('.sql') && (!upgradeMode || f<'010')).sort()
  for (const file of migrations) await db.exec(await readFile(new URL(file, migrationDir), 'utf8'))
  check((await query("select to_regclass('audit_events') is not null as ready")).rows[0].ready, true, 'fresh install runs every migration')
  const hash = await bcrypt.hash(password, 4)
  for (let i = 0; i < ids.length; i++) await query("insert into users(id,email,password_hash,first_name,surname,status,email_verified_at) values($1,$2,$3,'Test','User','approved',now())", [ids[i], i === 0 ? 'abdullahbozkir@gmail.com' : `user${i}@example.test`, hash])
  await query("insert into global_admins(user_id,email) values($1,'abdullahbozkir@gmail.com')", [ids[0]])
  const beforeUpgrade = (await query("select md5(string_agg(to_jsonb(u)::text,'' order by id)) as digest from users u")).rows[0].digest
  for (const file of migrations) await db.exec(await readFile(new URL(file, migrationDir), 'utf8'))
  check((await query("select md5(string_agg(to_jsonb(u)::text,'' order by id)) as digest from users u")).rows[0].digest,beforeUpgrade,'migration rerun preserves all user fields')
  await db.exec('create role hospital_api_test')
  const grants = (await readFile(new URL('../backend/init-runtime-role.sh',import.meta.url),'utf8')).split('grant usage on schema public')[1].split('\nSQL')[0]
  const permissions=('grant usage on schema public' + grants).replaceAll(':"runtime_user"','hospital_api_test')
  const operationGrants=permissions.split('\n').filter(line=>line.includes('operation_')).join('\n')
  await db.exec(upgradeMode?permissions.split('\n').filter(line=>!line.includes('operation_')).join('\n'):permissions)
  await db.exec('set role hospital_api_test')
  ;({ app } = await createApp({ pool, logger: false }))
  const tokens = ids.map(id => app.jwt.sign({ sub: id, mfa: true }))
  let clientAddress='127.0.0.1'
  const call = async (method, url, body, who = 0) => {
    const result = await app.inject({ remoteAddress:clientAddress, method, url: '/api' + url, headers: { authorization: `Bearer ${tokens[who]}`, origin: process.env.WEB_ORIGIN, ...(['POST','PUT','PATCH'].includes(method) ? { 'content-type': 'application/json' } : {}) }, ...(body !== undefined ? { payload: body } : {}) })
    return { status: result.statusCode, data: result.json(), headers: result.headers }
  }
  check((await call('GET','/admin/users')).data.length, 4, 'global admin sees all users')
  check((await call('GET','/admin/users',undefined,1)).status, 403, 'ordinary user cannot list all users')
  check((await call('GET',`/admin/users/${ids[1]}/logins`)).status, 200, 'admin login history works')
  check((await call('DELETE',`/admin/users/${ids[1]}`)).status, 409, 'user deletion cannot destroy records')
  check((await query('select count(*)::int as n from users')).rows[0].n, 4, 'user rows preserved')
  check((await call('POST','/auth/refresh')).data.error, 'refresh_required', 'empty JSON refresh reaches cookie validation')
  check((await call('POST','/auth/logout')).status, 200, 'empty JSON logout succeeds')
  const registrationWorkspace = (await call('POST','/workspaces',{ name:'Registration Hospital',institutionType:'Devlet hastanesi',fiscalYear:2026 },1)).data.id
  const registered = await call('POST','/auth/register',{ email:'applicant@example.test',password,firstName:'New',surname:'Applicant' })
  check(registered.status, 202, 'registration works without SMTP')
  const applicant = (await query("select id,status,email_verified_at from users where email='applicant@example.test'")).rows[0]
  check(applicant.status, 'pending', 'new registration needs admin approval')
  check((await query('select user_id from membership_requests where user_id=$1',[applicant.id])).rows.length, 0, 'application does not request institution access')
  check((await call('GET','/public/institutions')).status, 404, 'no public institution directory')
  check((await call('POST','/auth/login',{ email:'applicant@example.test',password })).data.error, 'membership_pending', 'unapproved applicant cannot sign in')
  check((await call('POST',`/admin/users/${applicant.id}/status`,{ status:'approved' })).status, 200, 'global admin approves applicant')
  check((await query('select status from users where id=$1',[applicant.id])).rows[0].status, 'approved', 'approval is persisted')
  check((await query('select user_id from workspace_members where user_id=$1',[applicant.id])).rows.length, 0, 'approval does not grant existing hospital access')
  const challenge = await call('POST','/auth/login',{ email:'user1@example.test',password })
  check(challenge.status, 200, 'password login starts MFA enrollment')
  const secret = challenge.data.manualSecret
  const token = generateSync({ secret })
  const wrong = String((Number(token) + 1) % 1000000).padStart(6,'0')
  check((await call('POST','/auth/mfa/verify',{ challenge:challenge.data.challenge,code:wrong })).status, 401, 'incorrect MFA code is rejected by real HTTP route')
  const verified = await call('POST','/auth/mfa/verify',{ challenge:challenge.data.challenge,code:token })
  check(verified.status, 200, 'valid MFA code signs in')
  check((await call('POST','/auth/mfa/verify',{ challenge:challenge.data.challenge,code:token })).status, 401, 'consumed MFA challenge cannot be reused')
  const ws = (await call('POST','/workspaces',{ name:'Test Hospital',institutionType:'Devlet hastanesi',fiscalYear:2026 },1)).data.id
  await query("insert into workspace_members(workspace_id,user_id,role) values($1,$2,'viewer'),($1,$3,'editor')",[ws,ids[2],ids[3]])
  const staffRows = [{ firstName:'Deneme',surname:'Personel',title:'Müdür',department:'Yönetim',nationalId:'11111111111',employeeCode:'P-001' }]
  await query("insert into institution_staff(workspace_id,national_id,first_name,surname,source,created_by) values($1,'11111111111','Deneme','Personel','excel',$2)",[ws,ids[1]])
  const prefix = `/workspaces/${ws}`
  const record = { periodMonth:'2026-12-01',kind:'Gider',category:'Elektrik',amount:1234.56,unitName:'Test',measurementBasis:'accrual' }
  const inserted = await call('POST',prefix+'/financial-records',record,1)
  check(inserted.status, 201, 'numeric financial amount is accepted')
  check((await call('POST',prefix+'/financial-records',record,2)).status,403,'viewer cannot write financial records')
  check((await call('GET',prefix+'/financial-records')).status,404,'nonmember cannot read another workspace even as global admin')
  check((await call('PATCH',prefix+`/financial-records/${inserted.data.id}`,{...record,amount:1300},3)).status,200,'editor can update record')
  check((await query("select actor_id from record_revisions where entity_id=$1 and operation='UPDATE'",[inserted.data.id])).rows[0].actor_id,ids[3],'revision attributes actual editor')
  check((await call('POST',prefix+'/financial-records',{...record,periodMonth:'2026-13-01'},1)).status,400,'invalid calendar month rejected before database')
  check((await call('POST',prefix+'/financial-records/import',{records:[record,{...record,amount:5}]},1)).data.records.length,2,'CSV batch saves transactionally')
  check((await call('POST',prefix+`/financial-records/${inserted.data.id}/void`,{reason:'Test correction'},3)).status,200,'reasoned void works')
  check((await query('select count(*)::int as n from financial_records')).rows[0].n,3,'void keeps financial row')
  const budget = await call('POST',prefix+'/budgets',{periodMonth:'2026-12-01',category:'Elektrik',amount:1000},1)
  check(budget.status,201,'budget creation works')
  check((await call('DELETE',prefix+`/budgets/${budget.data.id}`,undefined,1)).status,200,'budget can be archived')
  check((await query('select count(*)::int as n from budgets')).rows[0].n,1,'budget archive keeps row')
  const run = (await call('POST',prefix+'/audits',{sourceId:'destek-kalite',department:'Test',scope:'Quality',fieldworkDate:'2026-12-12',inspectorLabel:'Test'},1)).data
  const inventory = JSON.parse(await readFile(new URL('../src/audit-questions.json',import.meta.url),'utf8'))
  const q = inventory.questions.find(q=>q.sourceId==='destek-kalite')
  const foreign = inventory.questions.find(q=>q.sourceId!=='destek-kalite')
  check((await call('PUT',prefix+`/audits/${run.id}/answers`,{sourceQuestionId:foreign.id,answer:'Evet'},1)).status,400,'audit refuses question from different source')
  check((await call('PUT',prefix+`/audits/${run.id}/answers`,{sourceQuestionId:'invented',answer:'Evet'},1)).status,400,'audit refuses invented question')
  const answer = await call('PUT',prefix+`/audits/${run.id}/answers`,{sourceQuestionId:q.id,answer:'Hayır',answerMeaning:'finding-status',finding:{findingText:'Test issue',ownerLabel:'Test',actionText:'Plan',dueDate:'2020-01-01'}},1)
  check(answer.status,200,'audit answer and finding save')
  check(answer.data.answer.answer_meaning,'compliance','server owns question meaning; client cannot suppress findings')
  check(Boolean(answer.data.finding?.id),true,'noncompliance finding persisted')
  if(!upgradeMode){
    const openQuality=(await call('GET',prefix+'/operations',undefined,1)).data
    check([openQuality.findings,openQuality.actions],[1,1],'open finding and late quality action counted')
  }
  check((await call('POST',prefix+`/audits/${run.id}/close`,{},1)).status,409,'incomplete audit cannot close')
  check((await call('POST',prefix+`/findings/${answer.data.finding.id}/recheck`,{actionText:'Fixed issue',recheckEvidenceReference:'Evidence 123',recheckedByLabel:'Inspector',recheckResult:'passed'},1)).status,200,'evidence-backed recheck closes finding')
  check((await call('GET',prefix+`/audits/${run.id}/details`,undefined,1)).data.findings[0].status,'closed','closed finding survives reload')
  if(!upgradeMode) check((await call('GET',prefix+'/operations',undefined,1)).data.actions,0,'closed quality action excluded')
  const before = (await query('select count(*)::int as n from audit_answers')).rows[0].n
  check((await call('DELETE',prefix+`/audits/${run.id}`,undefined,1)).status,200,'audit archive works')
  check((await query('select count(*)::int as n from audit_runs')).rows[0].n,1,'archive keeps audit row')
  check((await query('select count(*)::int as n from audit_answers')).rows[0].n,before,'archive keeps answers')
  check((await query('select count(*)::int as n from findings')).rows[0].n,1,'archive keeps findings')
  const completeRun = (await call('POST',prefix+'/audits',{sourceId:'destek-kalite',department:'Test close',scope:'Quality',fieldworkDate:'2026-12-12',inspectorLabel:'Test'},1)).data
  for(const item of questionsForRun(inventory.questions, completeRun)) {
    const saved=await call('PUT',prefix+`/audits/${completeRun.id}/answers`,{sourceQuestionId:item.id,answer:'Evet'},1)
    assert.equal(saved.status,200,JSON.stringify(saved))
  }
  check((await call('POST',prefix+`/audits/${completeRun.id}/close`,{},1)).status,200,'complete audit can close')
  check((await call('PUT',prefix+`/audits/${completeRun.id}/answers`,{sourceQuestionId:q.id,answer:'Hayır'},1)).status,409,'closed audit cannot change')
  check((await call('DELETE',prefix+`/audits/${completeRun.id}`,undefined,1)).status,200,'closed audit can archive without data deletion')
  check((await query('select count(*)::int as n from audit_answers where audit_run_id=$1',[completeRun.id])).rows[0].n,33,'closed archive retains all 33 answers')
  // Exercise upgrades against a populated, entirely synthetic database.
  const fingerprint = async () => {
    const state = {}
    for (const table of ['users','global_admins','workspace_members','institution_staff','financial_records','budgets','audit_runs','audit_answers','findings','record_revisions','audit_events']) {
      const row=table==='institution_staff'?"(to_jsonb(t)-'archive_revision'-'archive_changed_by'-'archived_at')":'to_jsonb(t)'
      state[table]=(await query(`select count(*)::int as n,md5(string_agg(${row}::text,'' order by ${row}::text)) as digest from ${table} t`)).rows[0]
    }
    state.amount=(await query('select sum(amount) as total from financial_records')).rows[0].total
    return state
  }
  await query("insert into workspace_members(workspace_id,user_id,role) values($1,$2,'hospital_director')",[registrationWorkspace,ids[2]])
  if(upgradeMode){
    await db.exec('reset role;'+await readFile(new URL('010_operations.sql',migrationDir),'utf8'))
    const original=(await query("insert into operation_tasks(workspace_id,title,priority,created_by) values($1,'Legacy','normal',$2) returning id",[registrationWorkspace,ids[1]])).rows[0]
    await query('insert into operation_history(workspace_id,task_id,version,actor_id,snapshot) select workspace_id,id,version,created_by,to_jsonb(t) from operation_tasks t where id=$1',[original.id])
    const notice=(await query("insert into operation_notices(workspace_id,kind,title,description,priority,page) values($1,'task','Legacy','Synthetic','low','Test') returning id",[registrationWorkspace])).rows[0]
    await query('insert into operation_reads(notice_id,user_id) values($1,$2)',[notice.id,ids[1]])
    await query("insert into operation_documents(workspace_id,document_type,record_type,record_id,file_name,storage_key,mime_type,size_bytes,document_date,uploaded_by) values($1,'document','task',$2,'test.txt','test','text/plain',5,current_date,$3)",[registrationWorkspace,original.id,ids[1]])
  }
  const oldHashes=async()=>{
    await db.exec('reset role')
    const state={}
    for(const name of ['operation_tasks','operation_notices','operation_history','operation_reads','operation_documents']){
      state[name]=(await query(`select count(*)::int as n,md5(string_agg(to_jsonb(t)::text,'' order by to_jsonb(t)::text)) as digest from ${name} t`)).rows[0]
    }
    await db.exec('set role hospital_api_test')
    return state
  }
  const oldState=await oldHashes()
  const baseline = await fingerprint()
  const upgrade = (await Promise.all(['010_operations.sql','011_workflows.sql','012_staff_access.sql','013_staff_actions.sql','014_staff_archive.sql'].map(f=>readFile(new URL(f,migrationDir),'utf8')))).join('\n')
  await db.exec('reset role; begin;'+upgrade+'commit;'+operationGrants+'set role hospital_api_test')
  check(await oldHashes(),oldState,'all five previous operations tables retain complete row fingerprints')
  check(await fingerprint(),baseline,'first transaction preserves seeded accounts, finance and audit data')
  await db.exec('reset role; begin;'+upgrade+'commit; set role hospital_api_test')
  check((await query("select has_table_privilege('operation_tasks','DELETE') or has_table_privilege('operation_history','UPDATE') or has_table_privilege('operation_documents','SELECT') as excess")).rows[0].excess,false,'runtime restricted to required permissions')
  const directorPath='/workspaces/'+registrationWorkspace
  const localStaff=await call('GET',directorPath+'/personnel',undefined,2)
  check(localStaff.status,200,'director may view own personnel')
  check((await call('GET',prefix+'/personnel',undefined,2)).status,403,'director in another institution remains viewer here')
  check((await call('POST',directorPath+'/tasks',{title:'Test director'},2)).status,200,'director can create in own institution')
  check((await call('GET',directorPath+'/operations',undefined,3)).status,404,'outside editor denied summary')
  check((await call('GET',prefix+'/personnel',undefined,3)).status,403,'editor cannot manage personnel')
  check(await fingerprint(),baseline,'repeated migration preserves identities, finance totals, audits and staff')
  const tasks=prefix+'/tasks', notices=prefix+'/notifications', summary=prefix+'/operations'
  const staffImport = await call('POST',`/workspaces/${ws}/personnel/bulk`,{ rows:[{...staffRows[0],email:'staff@example.test',password}] },1)
  check(staffImport.status,200,'owner can bulk add staff')
  check((await call('GET',`/workspaces/${ws}/personnel`,undefined,1)).data.length,1,'staff list is workspace scoped')
  check((await call('POST',`/workspaces/${ws}/personnel/bulk`,{ rows:[{...staffRows[0],email:'staff2@example.test',password}] },2)).status,403,'viewer cannot bulk add staff')
  const afterImport=await fingerprint()
  const staffId=(await call('GET',prefix+'/personnel',undefined,1)).data[0].id
  const taskBody={title:'Kontrol',staffId,dueDate:'2020-01-01',priority:'urgent'}
  check((await call('POST',tasks,taskBody,2)).status,403,'viewer cannot create tasks')
  check((await call('POST',tasks,taskBody,0)).status,404,'nonmember cannot create tasks')
  check((await call('POST','/workspaces/'+registrationWorkspace+'/tasks',taskBody,1)).status,400,'cross-workspace assignee rejected')
  check((await call('POST',tasks,{...taskBody,dueDate:'2026-02-31'},1)).status,400,'impossible task date rejected')
  check((await call('POST',tasks,{...taskBody,created_by:ids[2]},1)).status,400,'creator injection rejected')
  const made=await call('POST',tasks,taskBody,1)
  check(made.status,200,'create task')
  const item=tasks+'/'+made.data.id
  check((await call('GET',tasks,undefined,2)).data.tasks.length,1,'viewer reads tasks')
  check((await call('GET',tasks,undefined,0)).status,404,'task list isolated')
  check((await call('PATCH',item,{version:1,status:'done'},2)).status,403,'viewer cannot complete')
  check((await call('PATCH','/workspaces/'+registrationWorkspace+'/tasks/'+made.data.id,{version:1,status:'done'},1)).status,404,'cross-workspace modification denied')
  check((await call('GET',summary,undefined,1)).data.overdue,1,'late task counted')
  check((await call('GET',notices,undefined,2)).data.length,0,'unmapped personal task does not broadcast')
  const broadcast=(await postGeneral()).data
  function postGeneral(){return call('POST',tasks,{title:'General'},1)}
  await call('PATCH',tasks+'/'+broadcast.id,{version:1,status:'cancelled'},1)
  const shared=(await call('GET',notices,undefined,2)).data[0]
  check((await call('POST',notices+'/'+shared.id+'/read',{},2)).status,200,'personal read receipt')
  check((await call('GET',summary,undefined,2)).data.unread,0,'read counter')
  check((await call('GET',summary,undefined,1)).data.unread,3,'other member unread preserved')
  check((await call('GET',notices,undefined,0)).status,404,'notifications isolated')
  check((await call('POST','/workspaces/'+registrationWorkspace+'/notifications/'+shared.id+'/read',{},1)).status,404,'foreign receipt rejected')
  for(const [i,status] of ['active','blocked','done'].entries()){
    const updated=await call('PATCH',item,{version:i+1,status,priority:'high'},3)
    check(updated.data.status,status,'editor updates '+status)
    check((await call('GET',summary,undefined,1)).data.open_tasks,i===2?0:1,'open count '+status)
    if(i===2) check(Boolean(updated.data.completed_at && updated.data.completed_by===ids[3]),true,'completion actor and timestamp')
  }
  check((await call('PATCH',item,{version:1,status:'active'},1)).status,409,'stale edit rejected')
  check((await query('select count(*)::int as n from operation_history where task_id=$1',[made.data.id])).rows[0].n,4,'append-only task history')
  const personal=(await call('GET',notices,undefined,1)).data.find(n=>n.user_id)
  check((await call('POST',notices+'/'+personal.id+'/read',{},2)).status,404,'private receipt denied')
  check((await call('GET',notices,undefined,2)).data.length,1,'private notices hidden')
  const cancelled=(await call('POST',tasks,taskBody,1)).data
  check((await call('PATCH',tasks+'/'+cancelled.id,{version:1,status:'cancelled'},1)).status,200,'cancel')
  check((await call('GET',summary,undefined,1)).data.overdue,0,'terminal tasks excluded')
  check((await call('GET','/admin/operation-notices',undefined,1)).status,403,'global view restricted')
  check((await call('GET','/admin/operation-notices')).status,200,'global announcements available')
  await db.exec('reset role; begin;'+upgrade+'commit; set role hospital_api_test')
  check((await query('select count(*)::int as n from operation_history where task_id=$1',[made.data.id])).rows[0].n,4,'populated task history survives migration')
  check(await fingerprint(),afterImport,'operations preserve all legacy fingerprints, financial sum and audit count')
  const exported = await call('GET',prefix+'/export',undefined,1)
  check(exported.data.financialRecords.length,3,'export includes voided financial history')
  check(exported.data.auditRuns.length,2,'export includes archived audits')
  check(exported.data.recordRevisions.length>0,true,'export includes financial revisions')
  check(exported.data.auditEvents.length>0,true,'export includes audit events')
  // Model a second local browser session without changing the application rate limits.
  clientAddress='127.0.0.2'
  const hubPath=prefix+'/hub'
  const link={staffId,userId:ids[3]}
  const post=(path,body,who=1)=>call('POST',prefix+'/'+path,body,who)
  check((await call('GET',hubPath,undefined,0)).status,404,'hub isolation')
  check((await call('GET',hubPath,undefined,2)).data.members,[],'viewer cannot list users')
  check((await post('links',link,3)).status,403,'editor cannot link accounts')
  check((await post('links',{...link,userId:ids[0]})).status,409,'foreign account refused')
  check((await post('links',link)).status,200,'director links staff explicitly')
  check((await post('links',link)).status,409,'no silent relinking')
  check((await call('GET',hubPath,undefined,1)).data.members.some(m=>m.staff_id===staffId),true,'manager sees mapping')
  const newTask=(await post('tasks',taskBody)).data
  check((await call('GET',notices,undefined,3)).data.some(n=>n.task_id===newTask.id),true,'direct delivery')
  check((await call('GET',notices,undefined,2)).data.some(n=>n.task_id===newTask.id),false,'no announcement for mapped task')
  check((await call('GET',tasks,undefined,3)).data.tasks.some(t=>t.id===newTask.id&&t.mine),true,'personal queue')
  const sample={staffId,kind:'document',title:'Test',description:'local',dueDate:'2027-01-01',details:{reference:'DOC-01'},previousId:null,findingId:null}
  check((await post('cases',sample,2)).status,403,'viewer cannot create workflow')
  const doc=(await post('cases',sample)).data
  check(Boolean(doc.id),true,'create document')
  const act=(event,version,who,taskId=doc.id)=>post('steps',{taskId,event,version,note:'proof-123'},who)
  check((await act('submit',1,1)).status,403,'only assignee submits')
  check((await act('submit',1,3)).status,200,'submit evidence')
  check((await act('approve',2,3)).status,403,'no self approval')
  check((await act('return',2,1)).status,200,'return with reason')
  check((await act('submit',3,3)).status,200,'resubmit')
  check((await act('approve',2,1)).status,409,'old approval refused')
  check((await call('PATCH',tasks+'/'+doc.id,{version:1,status:'done'},1)).status,409,'cannot bypass approval')
  check((await act('approve',4,1)).status,200,'independent approval')
  check((await act('read',5,3)).status,200,'document read receipt')
  check((await act('read',5,3)).status,409,'receipt cannot be duplicated')
  check((await act('respond',5,3)).status,409,'document is not a survey')
  check((await post('cases',{...sample,previousId:doc.id})).status,200,'new document revision')
  check((await post('cases',{...sample,previousId:doc.id})).status,409,'no duplicate revision')
  check((await act('archive',5,1)).status,200,'archive without deleting')
  check((await call('GET',tasks+'/'+doc.id+'/timeline',undefined,1)).data.length,8,'timeline keeps evidence and return')
  check((await call('GET',directorPath+'/tasks/'+doc.id+'/timeline',undefined,1)).data.length,0,'foreign timeline invisible')
  for(const [kind,details] of Object.entries({risk:{probability:4,impact:5},goal:{target:100,actual:87},meeting:{decision:'test'},training:{subject:'test'},asset:{serial:'test'},purchase:{amount:15},contract:{vendor:'test',amount:12},approval:{subject:'test'},maintenance:{equipment:'test'},survey:{question:'test'}})){
    const created=await post('cases',{...sample,kind,details})
    check(created.status,200,kind+' created')
    if(['training','survey'].includes(kind)){
      const id=created.data.id
      await act('submit',1,3,id)
      await act('approve',2,1,id)
      check((await act(kind==='training'?'attend':'respond',3,3,id)).status,200,'participation '+kind)
    }
  }
  check(await fingerprint(),afterImport,'all workflow types preserve existing records')
  const qualityRun=(await post('audits',{sourceId:'destek-kalite',department:'Test followup',scope:'Test',fieldworkDate:'2026-12-12',inspectorLabel:'Test'})).data
  const issue=(await call('PUT',prefix+`/audits/${qualityRun.id}/answers`,{sourceQuestionId:q.id,answer:'Hayır',finding:{findingText:'Missing',ownerLabel:'Test',actionText:'Pending'}},1)).data.finding
  const action={...sample,kind:'quality',findingId:issue.id,details:{cause:'test'}}
  const corrective=[(await post('cases',action)).data,(await post('cases',action)).data]
  check((await call('GET',summary,undefined,1)).data.actions,2,'two independent actions without double counting')
  const recheck=()=>post('findings/'+issue.id+'/recheck',{actionText:'Fixed',recheckEvidenceReference:'Ref123',recheckedByLabel:'Reviewer',recheckResult:'passed'})
  for(const task of corrective){
    check((await recheck()).status,409,'cannot close with pending actions')
    check((await act('submit',1,3,task.id)).status,200,'send action')
    if(task===corrective[0]){
      check((await post('steps',{taskId:task.id,event:'return',version:2,note:'Eksik kanıt'})).status,200,'return incomplete proof')
      check((await post('steps',{taskId:task.id,event:'submit',version:3,note:'proof-v2'},3)).status,200,'submit revised proof')
      const log=(await call('GET',tasks+'/'+task.id+'/timeline',undefined,1)).data
      check(log.filter(e=>['return','submit'].includes(e.event)).map(e=>e.note),['proof-123','Eksik kanıt','proof-v2'],'original proof and return history')
    }
    check((await act('approve',task===corrective[0]?4:2,1,task.id)).status,200,'verify action')
  }
  const failedCheck={actionText:'Original measure',recheckEvidenceReference:'Ref-old',recheckedByLabel:'Reviewer',recheckResult:'failed'}
  const checkPath='findings/'+issue.id+'/recheck'
  check((await post(checkPath,failedCheck,2)).status,403,'viewer cannot record effectiveness')
  check((await post(checkPath,failedCheck)).data.status,'recheck_failed','ineffective measure stays open')
  check((await recheck()).status,200,'existing audit review works after actions')
  const reviewed=(await call('GET',prefix+'/audits/'+qualityRun.id+'/details',undefined,1)).data
  check(reviewed.checks.map(c=>[c.event_type,c.action,c.evidence]),[['finding_closed','Fixed','Ref123'],['recheck_failed','Original measure','Ref-old']],'recheck evidence retained')
  check((await post(checkPath,failedCheck)).status,409,'closed finding immutable')
  const child=(await post('tasks',{...taskBody,parentId:newTask.id})).data
  const dependent=(await post('tasks',{...taskBody,dependsOn:newTask.id})).data
  const finish=id=>call('PATCH',tasks+'/'+id,{version:1,status:'done'},3)
  check((await finish(newTask.id)).status,409,'open child prevents premature completion')
  check((await finish(dependent.id)).status,409,'pending prerequisite')
  check((await finish(child.id)).status,200,'child completion')
  check((await finish(newTask.id)).status,200,'parent completion')
  check((await finish(dependent.id)).status,200,'dependent now allowed')
  const recurring=(await post('tasks',{...taskBody,title:'Repeat',dueDate:'2026-12-30',repeatDays:7})).data
  check((await finish(recurring.id)).status,200,'weekly completion')
  check((await finish(recurring.id)).status,409,'no replay')
  check((await call('GET',tasks,undefined,3)).data.tasks.filter(t=>t.title==='Repeat'&&t.due==='2027-01-06').length,1,'single next occurrence')
  const exp={periodMonth:'2026-01-01',category:'test',kind:'Gider',amount:100}
  check(model([exp],[],2026,2,0).forecast,null,'no forecast with missing months')
  check(model([exp],[],2026,1,0).forecast,1200,'annual estimate')
  check(model([exp],[{...exp,amount:120}],2026,1,0).rows[0].gap,-20,'budget difference')
  const digest=async()=>Promise.all(['operation_history','operation_tasks','operation_targets','operation_schedules','operation_links','operation_steps','operation_cases','operation_notices','operation_reads'].map(async table=>(await query(`select md5(string_agg(to_jsonb(t)::text,'' order by to_jsonb(t)::text)) as hash from ${table} t`)).rows[0].hash))
  const current=await digest()
  const allBefore=await fingerprint()
  await db.exec('reset role; begin;'+upgrade+'commit; set role hospital_api_test')
  check(await digest(),current,'rerun preserves all task, notice and workflow fingerprints')
  check(await fingerprint(),allBefore,'rerun preserves all protected legacy fingerprints')
  check((await query("select has_table_privilege('public','institution_staff','SELECT') as exposed")).rows[0].exposed,false,'no public personnel grant')
  check(parseMoney('1.234,56'),1234.56,'Turkish amount format')
  check(parseMoney('1234.56'),1234.56,'decimal dot does not multiply amount by 100')
  check(parseMoney('1,234.56'),1234.56,'English grouped amount format')
  check(parseCsv('Tür;Kalem;Tutar\nGelir;"Kalem; açıklama";1234,56')[1],['Gelir','Kalem; açıklama','1234,56'],'CSV quotes and decimal comma preserved')
  check(questionsForRun(inventory.questions,{source_id:'destek-kalite'}).length,33,'audit scope has 33 questions rather than 311')
  check(auditSummary({a:{answer:'Evet'},b:{answer:'Hayır'}},[{id:'a',answerMeaning:'finding-status'},{id:'b'}]).score,0,'status questions do not inflate compliance')
  clientAddress='127.0.9.9'
  const personPath=prefix+'/personnel/'+staffId
  const grantPath=personPath+'/access'
  const assignment=(await call('POST',personPath+'/assignments',{assignmentKey:'quality',assignmentLabel:'Kalite'},1)).data
  const receiptTask=await call('POST',tasks,{title:'Okundu testi',staffId,priority:'normal'},1)
  const markBody={id:receiptTask.data.id,version:receiptTask.data.version}
  const grant={assignmentId:assignment.id,permissions:['tasks','ack'],action:'create'}
  check((await call('POST',grantPath,grant,3)).status,403,'staff cannot issue accounts')
  check((await call('POST',directorPath+'/personnel/'+staffId+'/access',grant,2)).status,404,'cross hospital personnel denied')
  check((await call('POST',grantPath,{...grant,permissions:['admin']},1)).status,400,'only limited modules')
  const issued=await call('POST',grantPath,grant,1)
  check(issued.status,200,'manager generates staff credentials')
  const {username, password:temp}=issued.data
  check(!!username&&temp.length>=12,true,'generated username and temporary password')
  check((await call('GET',grantPath,undefined,1)).data.password,undefined,'temporary password not redisplayed')
  check((await call('POST',grantPath,grant,1)).status,409,'no duplicate accounts')
  const signIn=async(pass)=>call('POST','/auth/login',{email:username,password:pass})
  const start=await signIn(temp)
  check(start.data.enrollmentRequired,true,'staff MFA enrollment required')
  const verify=await call('POST','/auth/mfa/verify',{challenge:start.data.challenge,code:generateSync({secret:start.data.manualSecret})})
  check(verify.status,200,'staff MFA works')
  const staffIndex=tokens.push(verify.data.accessToken)-1
  const home=()=>call('GET','/staff/home',undefined,staffIndex)
  check((await home()).data.change,true,'forced password change')
  check((await home()).data.tasks,undefined,'data hidden before password change')
  check((await call('POST','/staff/password',{current:temp,password},staffIndex)).status,200,'new password saved')
  check((await signIn(temp)).status,401,'temporary password invalidated')
  check((await signIn(password)).data.enrollmentRequired,false,'personal password requires existing MFA')
  check((await call('GET','/me',undefined,staffIndex)).data.staffAccount,true,'staff routed to restricted portal')
  check((await call('POST','/workspaces',{name:'Test',institutionType:'Test',fiscalYear:2026},staffIndex)).status,403,'staff cannot create institutions')
  check((await call('GET',prefix+'/financial-records',undefined,staffIndex)).status,403,'full workspace denied')
  check(Array.isArray((await home()).data.tasks),true,'tasks granted')
  check((await call('POST','/staff/seen',{...markBody,id:ids[3]},staffIndex)).status,409,'foreign receipt refused')
  check((await call('POST','/staff/seen',markBody,staffIndex)).status,200,'acknowledge assigned task')
  check((await home()).data.tasks.some(t=>t.id===markBody.id&&t.seen),true,'read receipt displayed')
  check(!!(await call('GET',tasks,undefined,1)).data.tasks.find(t=>t.id===markBody.id)?.staff_seen_at,true,'manager sees current receipt')
  check((await home()).data.budget,undefined,'budget not granted')
  check((await call('POST',grantPath,{...grant,action:'update',revision:1},1)).status,409,'stale revision refused')
  const newDuty=await call('POST',personPath+'/assignments',{assignmentKey:'custom',assignmentLabel:'Birim sorumlusu'},1)
  check(newDuty.status,201,'custom duty from access dialog')
  const revokePath=(id,path=personPath)=>path+'/assignments/'+id+'/revoke'
  check((await call('POST',revokePath(assignment.id),{},2)).status,403,'viewer cannot revoke')
  check((await call('POST',revokePath(assignment.id,directorPath+'/personnel/'+staffId),{},2)).status,409,'foreign director cannot revoke')
  check((await call('POST',revokePath(newDuty.data.id),{},1)).data.accessClosed,false,'unrelated duty leaves session active')
  check((await home()).status,200,'unrelated duty session survives')
  check((await call('POST',revokePath(newDuty.data.id),{},1)).status,409,'duplicate revocation refused')
  const actionRequest=(event,extra={})=>call('POST','/staff/action',{...markBody,event,note:'İşlem notu',...extra},staffIndex)
  check((await actionRequest('active')).status,403,'legacy staff default read only')
  check((await call('POST',grantPath,{...grant,action:'update',revision:2,taskActions:['approve']},1)).status,400,'no manager actions')
  check((await call('POST',grantPath,{...grant,action:'update',revision:2,taskActions:['active','comment','done']},1)).status,200,'grant staff actions')
  check((await actionRequest('blocked')).status,403,'non-granted event')
  check((await actionRequest('active',{id:ids[3]})).status,409,'other task denied')
  check((await actionRequest('comment')).status,200,'staff note')
  check((await actionRequest('active')).status,200,'staff starts work')
  check((await actionRequest('active')).status,409,'old task version denied')
  check((await actionRequest('done',{version:markBody.version+1})).status,200,'staff completes simple task')
  check((await actionRequest('comment',{version:markBody.version+2})).status,409,'closed task protected')
  const edit=await call('POST',grantPath,{...grant,action:'update',revision:3,taskActions:[],permissions:['budget','quality','income','expense']},1)
  check(edit.status,200,'change permissions')
  const limited=(await home()).data
  check((await call('POST','/staff/seen',markBody,staffIndex)).status,403,'receipt permission revoked')
  check(limited.tasks,undefined,'revoked task scope')
  check(['budget','quality','income','expense'].every(k=>Array.isArray(limited[k])),true,'permitted summary data')
  const reset=await call('POST',grantPath,{...grant,action:'rotate',revision:4},1)
  check(reset.status,200,'generate fresh password')
  check((await home()).status,403,'old session blocked')
  await query("update operation_staff_access set expires_at=now()-interval '1 minute' where staff_id=$1",[staffId])
  check((await signIn(reset.data.password)).status,403,'temporary credential expired')
  check((await call('POST',grantPath,{action:'disable',revision:reset.data.revision},1)).status,200,'director disables account')
  check((await signIn(reset.data.password)).status,403,'disabled access rejected')
  const reopened=await call('POST',grantPath,{...grant,action:'rotate',revision:reset.data.revision+1},1)
  check(reopened.status,200,'reactivate for revoke test')
  const taskSnapshot=await oldHashes()
  const preserved=await fingerprint()
  const beforeReceipt=(await query('select count(*) as n from operation_staff_receipts')).rows
  check((await call('POST',revokePath(assignment.id),{},1)).data.accessClosed,true,'linked account disabled')
  check(await fingerprint(),preserved,'no personnel or accounting changes on revoke')
  check(await oldHashes(),taskSnapshot,'task and history rows unchanged')
  check((await signIn(reopened.data.password)).status,403,'old login denied')
  check((await call('GET',personPath+'/assignments',undefined,1)).data.length,0,'active list cleared')
  const reassigned=await call('POST',personPath+'/assignments',{assignmentKey:'quality',assignmentLabel:'Kalite'},1)
  check(reassigned.status,201,'same duty can be reassigned')
  check(reassigned.data.id!==assignment.id,true,'new assignment identity')
  check((await call('GET',personPath+'/assignments?history=1',undefined,1)).data.some(d=>d.id===assignment.id&&!!d.revoked_at),true,'old assignment preserved')
  check((await signIn(reopened.data.password)).status,403,'no implicit reactivation')
  check((await query('select count(*) as n from operation_staff_receipts')).rows,beforeReceipt,'receipts preserved')
  const archiveStaff=(archived,revision,user=1,path=personPath)=>call('POST',path+'/archive',{archived,revision},user)
  const directory=async()=> (await call('GET',prefix+'/personnel?includeArchived=1',undefined,1)).data.find(s=>s.id===staffId)
  check((await directory()).access_state,'disabled','disabled account labeled')
  const rev=(await call('GET',grantPath,undefined,1)).data.revision
  const liveAccount=await call('POST',grantPath,{...grant,assignmentId:reassigned.data.id,action:'rotate',revision:rev},1)
  check((await directory()).access_state,'temporary','temporary password labeled')
  check((await archiveStaff(true,0,2)).status,403,'viewer archive denied')
  check((await archiveStaff(true,0,2,directorPath+'/personnel/'+staffId)).status,409,'cross institution archive denied')
  check((await archiveStaff(true,0)).status,200,'archive staff')
  check((await archiveStaff(true,0)).status,409,'stale archive denied')
  check((await directory()).has_duty,false,'duties ended')
  check((await directory()).access_state,'disabled','archived access disabled')
  check((await call('GET',prefix+'/personnel',undefined,1)).data.length,0,'archived hidden')
  check((await call('POST',tasks,taskBody,1)).status,400,'archived assignee refused')
  check((await call('POST',personPath+'/assignments',{assignmentKey:'quality',assignmentLabel:'Kalite'},1)).status,404,'archived duties refused')
  check((await archiveStaff(false,1)).status,200,'restore staff')
  check((await directory()).access_state,'disabled','restored access remains disabled')
  check((await signIn(liveAccount.data.password)).status,403,'restored staff cannot reuse password')
  check(await oldHashes(),taskSnapshot,'archive retains tasks and history')
  const repeatAfterArchive=(await post('tasks',{...taskBody,title:'Archive repeat',dueDate:'2026-12-25',repeatDays:7})).data
  check((await archiveStaff(true,2)).status,200,'archive with weekly task')
  const archivedView=(await call('GET',tasks,undefined,3)).data
  check(archivedView.tasks.some(t=>t.id===repeatAfterArchive.id&&t.mine),false,'former assignee not marked responsible')
  check(archivedView.staff.some(s=>s.id===staffId),false,'archived person absent from picker')
  const countNotices=async who=>(await query('select count(*)::int as n from operation_notices where workspace_id=$1 and user_id=$2',[ws,who])).rows[0].n
  const formerBefore=await countNotices(ids[3])
  check((await call('PATCH',tasks+'/'+repeatAfterArchive.id,{version:1,status:'done'},1)).status,200,'manager closes previous occurrence')
  const nextItem=(await call('GET',tasks,undefined,1)).data.tasks.find(t=>t.title==='Archive repeat'&&t.id!==repeatAfterArchive.id)
  check(nextItem.staff_id,null,'next task unassigned')
  check(await countNotices(ids[3]),formerBefore,'no new alerts for archived assignee')
  check((await query('select n.user_id from operation_notices n join operation_targets g on g.notice_id=n.id where g.workspace_id=$1 and g.task_id=$2',[ws,nextItem.id])).rows.map(r=>r.user_id),[ids[1]],'only closing manager receives next occurrence')
  check((await archiveStaff(false,3)).status,200,'restore after repeat')
  const singlePath=directorPath+'/personnel'
  const one={firstName:'Test',surname:'Tek',title:'Memur',department:'Deneme'}
  const savedSingle=await call('POST',singlePath,{...one,email:'  Personel@Example.test  '},2)
  check(savedSingle.status,201,'director creates one person')
  check(savedSingle.data.email,'personel@example.test','manual email normalized')
  const noEmail=await call('POST',singlePath,{...one,surname:'Ek',email:''},2)
  check(noEmail.status,201,'manual staff without email')
  check(noEmail.data.email,null,'empty email stored as null')
  check((await call('GET',singlePath,undefined,2)).data.some(r=>r.id===savedSingle.data.id),true,'manual record persisted')
  check((await call('POST',prefix+'/personnel',one,2)).status,403,'viewer cannot add manually')
  console.log(`HTTP and data preservation workflows passed: ${checks} checks.`)
} finally { if(app) await app.close(); await db.close() }
