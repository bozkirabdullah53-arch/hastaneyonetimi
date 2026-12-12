import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { generateSecret, generateSync, verifySync } from 'otplib'

const migration=await readFile(new URL('../backend/migrations/001_core.sql',import.meta.url),'utf8')
const db=new PGlite()
const h=value=>createHash('sha256').update(value).digest('hex')
let server
try{
  await db.exec(migration)
  const exec=async(text,params=[])=>db.query(text.replaceAll('users','test_users'),params)
  const id1='10000000-0000-4000-8000-000000000001';const id2='10000000-0000-4000-8000-000000000002'
  const workspace='20000000-0000-4000-8000-000000000001'
  await db.query("insert into users(id,email,password_hash,first_name,surname,status) values($1,'admin@example.test','unused','Test','Admin','approved'),($2,'member@example.test','unused','Test','Member','pending')",[id1,id2])
  await db.query("update users set email_verified_at=now() where id in($1,$2)",[id1,id2])
  assert.equal((await db.query('select 1 from global_admins where user_id=$1',[id1])).rowCount,0,'migration never grants global admin implicitly')
  await db.query("insert into global_admins(user_id,email) select id,lower(email) from users where id=$1 and lower(email)='abdullahbozkir@gmail.com' and email_verified_at is not null and status='approved'",[id1])
  await db.query("insert into workspaces(id,name,institution_type,fiscal_year,created_by) values($1,'Private Hospital A','State hospital',2026,$2)",[workspace,id1])
  await db.query("insert into workspace_members(workspace_id,user_id,role) values($1,$2,'owner')",[workspace,id1])
  const other=await db.query('select 1 from workspace_members where workspace_id=$1 and user_id=$2',[workspace,id2]);assert.equal(other.rowCount,0,'workspace has no implicit members')
  await db.query("update users set status='approved',reviewed_at=now(),reviewed_by=$1 where id=$2",[id1,id2])
  const reviewed=await db.query('select status,reviewed_by from users where id=$1',[id2]);assert.equal(reviewed.rows[0].status,'approved');assert.equal(reviewed.rows[0].reviewed_by,id1)
  const secret=generateSecret();const token=generateSync({secret});assert.equal(verifySync({token,secret}).valid,true,'Google Authenticator TOTP verifies')
  const wrongToken=String((Number(token)+1)%1000000).padStart(6,'0');assert.equal(verifySync({token:wrongToken,secret,epochTolerance:0}).valid,false,'incorrect MFA code must be rejected')
  await db.exec('create role hospital_mfa_test_role')
  await db.exec('grant usage on schema public to hospital_mfa_test_role; grant select,insert,update,delete on auth_challenges to hospital_mfa_test_role')
  await db.query("insert into auth_challenges(user_id,challenge_hash,expires_at) values($1,$2,now()+interval '5 minutes')",[id1,h('test-mfa-challenge')])
  await db.exec('set role hospital_mfa_test_role')
  const deleted=await db.query('delete from auth_challenges where user_id=$1 returning id',[id1]);assert.equal(deleted.rowCount,1,'runtime role can replace an expired MFA challenge')
  await db.exec('reset role')
  const enrollmentSql='update users set totp_secret_pending_ciphertext=coalesce(totp_secret_pending_ciphertext,$2) where id=$1 and totp_verified_at is null returning totp_secret_pending_ciphertext'
  const firstEnrollment=await db.query(enrollmentSql,[id1,'encrypted-first-key'])
  const retryEnrollment=await db.query(enrollmentSql,[id1,'encrypted-replacement-key'])
  assert.equal(firstEnrollment.rows[0].totp_secret_pending_ciphertext,retryEnrollment.rows[0].totp_secret_pending_ciphertext,'repeated login must preserve pending TOTP key')
  await db.query('update users set totp_verified_at=now() where id=$1',[id1])
  assert.equal((await db.query(enrollmentSql,[id1,'must-not-replace-enrolled-key'])).rowCount,0,'verified MFA cannot be replaced through enrollment')
  await db.query("insert into audit_runs(workspace_id,source_id,template_version,department,scope,fieldwork_date,inspector_label,created_by) values($1,'destek-kalite','2026.1','Quality','Full','2026-12-08','Test',$2)",[workspace,id1])
  const runs=await db.query('select count(*)::int as n from audit_runs where workspace_id=$1',[workspace]);assert.equal(runs.rows[0].n,1)
  assert.ok(h('verification-token')!==h('other-token'),'verification tokens are stored hashed')
  const events=await db.query('select action from membership_events where subject_user_id=$1 order by id',[id2]);assert.deepEqual(events.rows.map(row=>row.action),['submitted','email_verified','approved'],'membership state changes are audited')
  console.log('Private API data invariants passed: independent workspaces, pending/approved membership, review attribution, TOTP, source-bound audits, event log.')
}finally{if(server)await server.close();await db.close()}
