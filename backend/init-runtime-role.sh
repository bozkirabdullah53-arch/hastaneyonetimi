#!/bin/sh
set -eu

psql -v ON_ERROR_STOP=1 --username "${POSTGRES_USER:-$PGUSER}" --dbname "${POSTGRES_DB:-$PGDATABASE}" \
  --set=runtime_user="$API_DB_USER" --set=runtime_password="$API_DB_PASSWORD" <<'SQL'
select format('create role %I login password %L', :'runtime_user', :'runtime_password') where not exists(select 1 from pg_roles where rolname=:'runtime_user') \gexec
select format('alter role %I password %L', :'runtime_user', :'runtime_password') \gexec
select format('grant connect on database %I to %I', current_database(), :'runtime_user') \gexec
grant usage on schema public to :"runtime_user";
grant select,insert on users to :"runtime_user";
grant update(status,reviewed_at,reviewed_by,review_note,password_hash,failed_login_count,locked_until,totp_secret_ciphertext,totp_secret_pending_ciphertext,totp_verified_at,email_verification_hash,email_verification_expires,email_verified_at,updated_at) on users to :"runtime_user";
grant select on global_admins to :"runtime_user";
grant select,insert,update,delete on auth_challenges to :"runtime_user";
grant select,insert,update on refresh_sessions to :"runtime_user";
grant select on membership_events to :"runtime_user";
grant select,insert,update on workspaces to :"runtime_user";
grant select,insert,update,delete on workspace_members to :"runtime_user";
grant select,insert,update on financial_records to :"runtime_user";
grant select,insert,update on budgets to :"runtime_user";
revoke delete on budgets from :"runtime_user";
grant select,insert,update on audit_runs,audit_answers,findings to :"runtime_user";
grant select,insert on record_revisions to :"runtime_user";
grant select,insert on user_login_logs to :"runtime_user";
grant select,insert,update on institution_staff to :"runtime_user";
grant select,insert,update on institution_staff_assignments to :"runtime_user";
grant select,insert on audit_events to :"runtime_user";
grant select,insert on institution_staff to :"runtime_user";
grant select,insert,update on workspace_staff_profiles to :"runtime_user";
grant select,insert,update on membership_requests to :"runtime_user";
grant select,insert on operation_staff_receipts to :"runtime_user";
grant select,insert,update on operation_staff_access to :"runtime_user";
grant select,insert on operation_targets,operation_schedules,operation_links,operation_steps,operation_cases to :"runtime_user";
grant update(stage,version) on operation_cases to :"runtime_user";
grant select,insert on operation_tasks,operation_history,operation_notices,operation_reads to :"runtime_user";
grant update(status,priority,staff_id,due_date,completed_at,completed_by,updated_at,version) on operation_tasks to :"runtime_user";
grant usage,select on all sequences in schema public to :"runtime_user";
grant execute on function review_membership_request(uuid,text,text,uuid) to :"runtime_user";
revoke execute on function admin_delete_user(uuid,uuid) from :"runtime_user";
grant execute on function delete_workspace_audit_runs(uuid,uuid[],uuid) to :"runtime_user";
SQL
