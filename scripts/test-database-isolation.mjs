import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

const sql = await readFile(new URL('../supabase/migrations/20261208190000_private_workspace_core.sql', import.meta.url), 'utf8')
const db = new PGlite()
const userA = '00000000-0000-4000-8000-000000000001'
const userB = '00000000-0000-4000-8000-000000000002'
const workspaceA = '10000000-0000-4000-8000-000000000001'
const workspaceB = '10000000-0000-4000-8000-000000000002'
const recordA = '20000000-0000-4000-8000-000000000001'
const draftRecord = '20000000-0000-4000-8000-000000000002'

try {
  await db.exec(`
    create schema auth;
    create role anon nologin;
    create role authenticated nologin;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}'::jsonb) $$;
    insert into auth.users(id) values ('${userA}'),('${userB}');
  `)
  await db.exec(sql)
  await db.exec(`grant usage on schema public to authenticated; grant authenticated to current_user;`)
  await db.exec(`
    insert into public.workspaces(id,owner_id,institution_name,institution_type,fiscal_year)
    values ('${workspaceA}','${userA}','Test institution A','State hospital',2026),
           ('${workspaceB}','${userB}','Test institution B','State hospital',2026);
  `)

  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${userA}',false); select set_config('request.jwt.claims','{"sub":"${userA}","role":"authenticated","aal":"aal2"}',false);`)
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

  await db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.sub','${userA}',false); select set_config('request.jwt.claims','{"sub":"${userA}","role":"authenticated","aal":"aal2"}',false);`)
  const voidResult = await db.query(`select public.void_financial_record($1,$2)`,[draftRecord,'Test correction reason'])
  assert.equal(voidResult.rows.length,1)
  const voided = await db.query(`select status,void_reason from public.financial_records where id=$1`,[draftRecord])
  assert.equal(voided.rows[0].status,'voided')
  assert.equal(voided.rows[0].void_reason,'Test correction reason')

  console.log('Database isolation passed: RLS, MFA claim, immutable close, reasoned void, and append revision path.')
} finally {
  await db.close()
}
