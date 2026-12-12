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
  const call = async (method, url, body, who = 0) => {
    const result = await app.inject({ method, url: '/api' + url, headers: { authorization: `Bearer ${tokens[who]}`, origin: process.env.WEB_ORIGIN, ...(['POST','PUT','PATCH'].includes(method) ? { 'content-type': 'application/json' } : {}) }, ...(body !== undefined ? { payload: body } : {}) })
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
  const registered = await call('POST','/auth/register',{ email:'applicant@example.test',password,firstName:'New',surname:'Applicant',workspaceId:registrationWorkspace,requestedRole:'viewer' })
  check(registered.status, 202, 'registration works without SMTP')
  const applicant = (await query("select id,status,email_verified_at from users where email='applicant@example.test'")).rows[0]
  check(applicant.status, 'pending', 'new registration needs admin approval')
  check((await query('select requested_role from membership_requests where user_id=$1',[applicant.id])).rows[0].requested_role, 'viewer', 'registration stores institution role request')
  check((await call('POST','/auth/login',{ email:'applicant@example.test',password })).data.error, 'membership_pending', 'unapproved applicant cannot sign in')
  check((await call('POST',`/admin/users/${applicant.id}/status`,{ status:'approved' })).status, 200, 'global admin approves applicant')
  check((await query('select status from users where id=$1',[applicant.id])).rows[0].status, 'approved', 'approval is persisted')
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
  const staffImport = await call('POST',`/workspaces/${ws}/personnel/bulk`,{ rows:[{...staffRows[0],email:'staff@example.test',password}] },1)
  check(staffImport.status,200,'owner can bulk add staff')
  check((await call('GET',`/workspaces/${ws}/personnel`,undefined,1)).data.length,1,'staff list is workspace scoped')
  check((await call('POST',`/workspaces/${ws}/personnel/bulk`,{ rows:[{...staffRows[0],email:'staff2@example.test',password}] },2)).status,403,'viewer cannot bulk add staff')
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
      state[table]=(await query(`select count(*)::int as n,md5(string_agg(to_jsonb(t)::text,'' order by to_jsonb(t)::text)) as digest from ${table} t`)).rows[0]
    }
    state.amount=(await query('select sum(amount) as total from financial_records')).rows[0].total
    return state
  }
  await query("insert into workspace_members(workspace_id,user_id,role) values($1,$2,'hospital_director')",[registrationWorkspace,ids[2]])
  const baseline = await fingerprint()
  const upgrade = await readFile(new URL('010_operations.sql',migrationDir),'utf8')
  await db.exec('reset role; begin;'+upgrade+'commit;'+operationGrants+'set role hospital_api_test')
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
  const shared=(await call('GET',notices,undefined,2)).data[0]
  check((await call('POST',notices+'/'+shared.id+'/read',{},2)).status,200,'personal read receipt')
  check((await call('GET',summary,undefined,2)).data.unread,0,'read counter')
  check((await call('GET',summary,undefined,1)).data.unread,1,'other member unread preserved')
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
  check(await fingerprint(),baseline,'operations preserve all legacy fingerprints, financial sum and audit count')
  const exported = await call('GET',prefix+'/export',undefined,1)
  check(exported.data.financialRecords.length,3,'export includes voided financial history')
  check(exported.data.auditRuns.length,2,'export includes archived audits')
  check(exported.data.recordRevisions.length>0,true,'export includes financial revisions')
  check(exported.data.auditEvents.length>0,true,'export includes audit events')
  check(parseMoney('1.234,56'),1234.56,'Turkish amount format')
  check(parseMoney('1234.56'),1234.56,'decimal dot does not multiply amount by 100')
  check(parseMoney('1,234.56'),1234.56,'English grouped amount format')
  check(parseCsv('Tür;Kalem;Tutar\nGelir;"Kalem; açıklama";1234,56')[1],['Gelir','Kalem; açıklama','1234,56'],'CSV quotes and decimal comma preserved')
  check(questionsForRun(inventory.questions,{source_id:'destek-kalite'}).length,33,'audit scope has 33 questions rather than 311')
  check(auditSummary({a:{answer:'Evet'},b:{answer:'Hayır'}},[{id:'a',answerMeaning:'finding-status'},{id:'b'}]).score,0,'status questions do not inflate compliance')
  console.log(`HTTP and data preservation workflows passed: ${checks} checks.`)
} finally { if(app) await app.close(); await db.close() }
