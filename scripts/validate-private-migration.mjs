import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

const sql=await readFile(new URL('../backend/migrations/001_core.sql',import.meta.url),'utf8')
const requirements=[
  ['membership requests default pending',/status text not null default 'pending' check\(status in \('pending','approved','rejected','suspended'\)\)/i],
  ['global admin email pinned',/check\(lower\(email\)='abdullahbozkir@gmail\.com'\)/i],
  ['workspace members role scoped',/primary key\(workspace_id,user_id\)/i],
  ['financial workspace binding',/workspace_id uuid not null references workspaces\(id\)/i],
  ['audit answer source question identity',/unique\(audit_run_id,source_question_id\)/i],
  ['UD requires a reason',/answer<>'UD' or length\(trim\(coalesce\(ud_reason,''\)\)\)>=3/i],
  ['findings close after successful evidence-backed recheck',/status<>'closed' or \(recheck_result='passed'[\s\S]*?recheck_evidence_reference/i],
  ['financial records cannot hard delete',/financial records cannot be deleted; use reasoned void/i],
  ['closed audit is immutable',/closed audit runs are immutable/i],
  ['revision history append only',/revision history is append-only/i],
  ['membership state changes are audited',/create trigger users_membership_event after insert or update of status,email_verified_at on users/i],
  ['workspace membership includes viewer/editor roles',/role text not null check\(role in \('owner','editor','viewer'\)\)/i],
]
const missing=requirements.filter(([,pattern])=>!pattern.test(sql)).map(([name])=>name)
if(missing.length){console.error(missing.join('\n'));process.exit(1)}
const db=new PGlite()
try{await db.exec(sql);const tables=await db.query("select count(*)::int as n from information_schema.tables where table_schema='public'");if(tables.rows[0].n<12)throw new Error(`Expected core tables; got ${tables.rows[0].n}`);console.log(`Private migration valid: ${requirements.length} invariants, ${tables.rows[0].n} tables.`)}finally{await db.close()}
