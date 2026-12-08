import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

const sql = await readFile(new URL('../supabase/migrations/20261208200000_membership_approval.sql', import.meta.url), 'utf8')
const db = new PGlite()
const userA = '00000000-0000-4000-8000-000000000001'
const userB = '00000000-0000-4000-8000-000000000002'
const userC = '00000000-0000-4000-8000-000000000003'
const workspaceA = '10000000-0000-4000-8000-000000000001'
const workspaceB = '10000000-0000-4000-8000-000000000002'
const recordA = '20000000-0000-4000-8000-000000000001'
const draftRecord = '20000000-0000-4000-8000-000000000002'

try {
  await db.exec(`
    create schema auth;
    create role anon nologin;
    create role authenticated nologin;
    create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,raw_user_meta_data jsonb default '{}'::jsonb);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}'::jsonb) $$;
  `)
  await db.exec(sql)
  await db.exec(`insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data) values ('${userA}','abdullahbozkir@gmail.com',now(),'{"first_name":"Abdullah","surname":"Bozkır"}'),('${userB}','owner-b@example.test',now(),'{"first_name":"Owner","surname":"Beta"}'),('${userC}','abdullahbozkir@gmail.com',null,'{"first_name":"Imposter","surname":"Test"}')`)
  const adminSeed = await db.query(`select status from public.membership_requests where user_id=$1`,[userA])
  assert.equal(adminSeed.rows[0].status,'approved','configured global administrator is pre-approved')
  const adminSeedRow = await db.query(`select email from public.global_admins where user_id=$1`,[userA])
  assert.equal(adminSeedRow.rows[0].email,'abdullahbozkir@gmail.com','global admin identity seeded from verified Auth account')
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${userC}',false); select set_config('request.jwt.claims','{"sub":"${userC}","email":"abdullahbozkir@gmail.com","role":"authenticated","aal":"aal2"}',false);`)
  const unverifiedAdmin = await db.query(`select public.is_global_admin() as allowed`)
  assert.equal(unverifiedAdmin.rows[0].allowed,false,'unverified account cannot impersonate the global admin email')
  await db.exec(`reset role`)
  await db.exec(`grant usage on schema public to authenticated; grant authenticated to current_user;`)
  await db.exec(`
    insert into public.workspaces(id,owner_id,institution_name,institution_type,fiscal_year)
    values ('${workspaceA}','${userA}','Test institution A','State hospital',2026),
           ('${workspaceB}','${userB}','Test institution B','State hospital',2026);
  `)

  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${userA}',false); select set_config('request.jwt.claims','{"sub":"${userA}","email":"abdullahbozkir@gmail.com","role":"authenticated","aal":"aal2"}',false);`)
  await db.exec(`insert into public.financial_records(id,workspace_id,period_month,event_type,category,amount,source,unit_name,created_by,status) values ('${recordA}','${workspaceA}','2026-01-01','Gider','Closed category',10.00,'Manuel giriş','Test unit','${userA}','closed'),('${draftRecord}','${workspaceA}','2026-01-01','Gider','Draft category',11.00,'Manuel giriş','Test unit','${userA}','draft')`)
  const ownRows = await db.query(`select id from public.financial_records`)
  assert.equal(ownRows.rows.length,2,'owner can read own workspace records')
  await assert.rejects(db.query(`insert into public.financial_records(workspace_id,period_month,event_type,category,amount,source,unit_name,created_by) values ('${workspaceB}','2026-01-01','Gider','Cross tenant',1,'Manuel giriş','x','${userA}') returning id`),error=>error.code==='42501','cross-workspace write must be rejected by RLS')
  await assert.rejects(db.exec(`update public.financial_records set amount=0.01 where id='${recordA}'`),'closed records must stay immutable')
  await assert.rejects(db.exec(`delete from public.financial_records where id='${draftRecord}'`),'hard delete must be rejected')
  const revisions = await db.query(`select actor_id,operation from public.record_revisions where entity_id=$1`,[recordA])
  assert.equal(revisions.rows.length,1,'revision trigger writes immutable history')
  assert.equal(revisions.rows[0].actor_id,userA,'revision actor matches authenticated user')

  await db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.sub','${userB}',false); select set_config('request.jwt.claims','{"sub":"${userB}","role":"authenticated","aal":"aal2"}',false);`)
  const foreignRows = await db.query(`select id from public.financial_records`)
  assert.equal(foreignRows.rows.length,0,'other user cannot discover workspace record')

  await db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.sub','${userA}',false); select set_config('request.jwt.claims','{"sub":"${userA}","role":"authenticated","aal":"aal1"}',false);`)
  const mfaRows = await db.query(`select id from public.financial_records`)
  assert.equal(mfaRows.rows.length,0,'aal1 session cannot read sensitive rows')
  await db.exec(`reset role`)
  const pendingStatus = await db.query(`select status from public.membership_requests where user_id=$1`,[userB])
  assert.equal(pendingStatus.rows[0].status,'pending','new member starts pending')
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${userA}',false); select set_config('request.jwt.claims','{"sub":"${userA}","email":"abdullahbozkir@gmail.com","role":"authenticated","aal":"aal2"}',false);`)
  await db.query(`select public.review_membership_request($1,'approved','Test approval')`,[userB])
  await db.exec(`reset role`)
  const approvedMembership = await db.query(`select status,reviewed_by from public.membership_requests where user_id=$1`,[userB])
  assert.equal(approvedMembership.rows[0].status,'approved','global admin can approve a pending member')
  assert.equal(approvedMembership.rows[0].reviewed_by,userA,'approval records reviewing admin')
  await db.exec(`update public.membership_requests set status='pending',reviewed_at=null,reviewed_by=null where user_id='${userB}'`)
  await db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.sub','${userB}',false); select set_config('request.jwt.claims','{"sub":"${userB}","role":"authenticated","aal":"aal2"}',false);`)
  const pendingAdmin = await db.query(`select public.is_global_admin() as allowed`)
  assert.equal(pendingAdmin.rows[0].allowed,false,'non-global member cannot act as admin')
  const pendingRows = await db.query(`select id from public.financial_records`)
  assert.equal(pendingRows.rows.length,0,'pending member cannot read protected rows')
  await assert.rejects(db.query(`select public.create_private_workspace('Pending hospital','State hospital',2026::smallint)`),error=>error.code==='42501','pending member cannot create a workspace')
  await assert.rejects(db.query(`select public.review_membership_request($1,'approved','unauthorized')`,[userA]),error=>error.code==='42501','pending member cannot approve another account')

  await db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.sub','${userA}',false); select set_config('request.jwt.claims','{"sub":"${userA}","email":"abdullahbozkir@gmail.com","role":"authenticated","aal":"aal2"}',false);`)
  const voidResult = await db.query(`select public.void_financial_record($1,$2)`,[draftRecord,'Test correction reason'])
  assert.equal(voidResult.rows.length,1)
  const voided = await db.query(`select status,void_reason from public.financial_records where id=$1`,[draftRecord])
  assert.equal(voided.rows[0].status,'voided')
  assert.equal(voided.rows[0].void_reason,'Test correction reason')

  console.log('Database isolation passed: RLS, MFA claim, immutable close, reasoned void, and append revision path.')
} finally {
  await db.close()
}
