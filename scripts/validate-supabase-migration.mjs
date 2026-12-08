import { readFile } from 'node:fs/promises'

const sql = await readFile(new URL('../supabase/migrations/20261208190000_private_workspace_core.sql', import.meta.url), 'utf8')
const requirements = [
  ['RLS on financial records', /alter table public\.financial_records enable row level security/i],
  ['RLS on audit answers', /alter table public\.audit_answers enable row level security/i],
  ['RLS owner predicate on financial rows', /create policy financial_records_owner_all[\s\S]*?user_owns_workspace\(workspace_id\)/i],
  ['RLS owner predicate on audit answers', /create policy audit_answers_owner_all[\s\S]*?user_owns_workspace\(workspace_id\)/i],
  ['UD reason constraint', /answer <> 'UD' or length\(trim\(coalesce\(ud_reason,''\)\)\) >= 3/i],
  ['Finding requires successful recheck to close', /status <> 'closed' or \(recheck_result = 'passed'[\s\S]*?recheck_evidence_reference/i],
  ['Append only audit event guard', /audit_events_no_update[\s\S]*?reject_audit_event_mutation/i],
  ['Revision records protected from client writes', /create policy record_revisions_select_owner[\s\S]*?user_owns_workspace\(workspace_id\)/i],
  ['Compound workspace to audit answer relationship', /foreign key \(workspace_id,audit_run_id,source_question_id,audit_answer_id\)[\s\S]*?references public\.audit_answers\(workspace_id,audit_run_id,source_question_id,id\)/i],
  ['Closed financial records protected', /financial_records_reject_closed[\s\S]*?reject_closed_period_mutation/i],
  ['MFA enforced in owner predicate', /coalesce\(auth\.jwt\(\)->>'aal','aal1'\)='aal2'[\s\S]*?exists\(select 1 from public\.workspaces/i],
  ['No hard deletion of financial records', /financial records cannot be deleted; void them with a reason/i],
  ['Reasoned record void RPC', /function public\.void_financial_record[\s\S]*?void_reason=trim\(reason\)/i],
]

const missing = requirements.filter(([, pattern]) => !pattern.test(sql)).map(([name]) => name)
if (missing.length) {
  console.error(`Migration security checks failed:\n- ${missing.join('\n- ')}`)
  process.exit(1)
}
console.log(`Migration static checks passed: ${requirements.length} security invariants.`)
