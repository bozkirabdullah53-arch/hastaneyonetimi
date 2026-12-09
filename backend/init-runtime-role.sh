#!/bin/sh
set -eu

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  --set=runtime_user="$API_DB_USER" --set=runtime_password="$API_DB_PASSWORD" <<'SQL'
select format('create role %I login password %L', :'runtime_user', :'runtime_password') where not exists(select 1 from pg_roles where rolname=:'runtime_user') \gexec
select format('alter role %I password %L', :'runtime_user', :'runtime_password') \gexec
select format('grant connect on database %I to %I', current_database(), :'runtime_user') \gexec
grant usage on schema public to :"runtime_user";
grant select,insert on users to :"runtime_user";
grant update(password_hash,failed_login_count,locked_until,totp_secret_ciphertext,totp_secret_pending_ciphertext,totp_verified_at,email_verification_hash,email_verification_expires,email_verified_at,updated_at) on users to :"runtime_user";
grant select,insert,update on global_admins to :"runtime_user";
grant select,insert,update on auth_challenges to :"runtime_user";
grant select,insert,update on refresh_sessions to :"runtime_user";
grant select,insert on membership_events to :"runtime_user";
grant select,insert,update on workspaces to :"runtime_user";
grant select,insert,update,delete on workspace_members to :"runtime_user";
grant select,insert,update on financial_records to :"runtime_user";
grant select,insert,update on budgets,audit_runs,audit_answers,findings to :"runtime_user";
grant select,insert on record_revisions to :"runtime_user";
grant usage,select on all sequences in schema public to :"runtime_user";
grant execute on function review_membership_request(uuid,text,text,uuid) to :"runtime_user";
SQL
