create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  password_hash text not null,
  first_name text not null check(length(trim(first_name)) between 1 and 80),
  surname text not null check(length(trim(surname)) between 1 and 100),
  status text not null default 'pending' check(status in ('pending','approved','rejected','suspended')),
  email_verification_hash text,
  email_verification_expires timestamptz,
  email_verified_at timestamptz,
  totp_secret_ciphertext text,
  totp_secret_pending_ciphertext text,
  totp_verified_at timestamptz,
  requested_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references users(id),
  review_note text,
  failed_login_count integer not null default 0,
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists global_admins (
  user_id uuid primary key references users(id) on delete restrict,
  email text not null unique check(lower(email)='abdullahbozkir@gmail.com'),
  created_at timestamptz not null default now()
);

insert into global_admins(user_id,email)
select id,lower(email) from users
where lower(email)='abdullahbozkir@gmail.com' and email_verified_at is not null and status='approved'
on conflict(user_id) do nothing;

create table if not exists auth_challenges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  challenge_hash text not null unique,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  attempts smallint not null default 0 check(attempts between 0 and 5),
  created_at timestamptz not null default now()
);
create index if not exists auth_challenges_expiry_idx on auth_challenges(expires_at);

create table if not exists refresh_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  replaced_by_hash text,
  created_at timestamptz not null default now()
);
create index if not exists refresh_sessions_user_idx on refresh_sessions(user_id,expires_at) where revoked_at is null;

create table if not exists membership_events (
  id bigint generated always as identity primary key,
  actor_id uuid references users(id),
  subject_user_id uuid not null references users(id),
  action text not null check(action in ('submitted','email_verified','approved','rejected','suspended')),
  note text,
  occurred_at timestamptz not null default now()
);
revoke update,delete on membership_events from public;

create or replace function record_membership_event()
returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
declare event_action text;
begin
  if tg_op='INSERT' then
    event_action := 'submitted';
  elsif old.email_verified_at is null and new.email_verified_at is not null then
    event_action := 'email_verified';
  elsif old.status is distinct from new.status then
    event_action := new.status;
  else
    return new;
  end if;
  insert into membership_events(actor_id,subject_user_id,action,note)
  values(new.reviewed_by,new.id,event_action,new.review_note);
  return new;
end;
$$;
drop trigger if exists users_membership_event on users;
create trigger users_membership_event after insert or update of status,email_verified_at on users for each row execute function record_membership_event();

create or replace function touch_user_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at=now(); return new; end;
$$;
drop trigger if exists users_touch_updated_at on users;
create trigger users_touch_updated_at before update on users for each row execute function touch_user_updated_at();

create table if not exists workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check(length(trim(name)) between 2 and 200),
  institution_type text not null,
  fiscal_year smallint not null check(fiscal_year between 2000 and 2200),
  currency char(3) not null default 'TRY' check(currency='TRY'),
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists workspace_members (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  role text not null check(role in ('owner','editor','viewer')),
  joined_at timestamptz not null default now(),
  primary key(workspace_id,user_id)
);

create table if not exists financial_records (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  period_month date not null check(extract(day from period_month)=1),
  event_type text not null check(event_type in ('Gelir','Gider')),
  category text not null check(length(trim(category)) between 1 and 160),
  subcategory text,
  amount numeric(18,2) not null check(amount>0),
  unit_name text not null,
  measurement_basis text not null check(measurement_basis in ('accrual','cash')),
  source_reference text,
  status text not null default 'draft' check(status in ('draft','reviewed','closed','voided')),
  void_reason text,
  voided_at timestamptz,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(workspace_id,id)
);
create index if not exists financial_workspace_period_idx on financial_records(workspace_id,period_month,event_type) where voided_at is null;

create table if not exists budgets (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  period_month date not null check(extract(day from period_month)=1),
  category text not null,
  amount numeric(18,2) not null check(amount>=0),
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  unique(workspace_id,id)
);

create table if not exists audit_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  source_id text not null,
  template_version text not null,
  department text not null,
  scope text not null,
  fieldwork_date date not null,
  inspector_label text not null,
  status text not null default 'draft' check(status in ('draft','in_progress','review','closed')),
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  unique(workspace_id,id)
);

create table if not exists audit_answers (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  audit_run_id uuid not null,
  source_question_id text not null,
  answer text not null check(answer in ('Evet','Hayır','UD')),
  answer_meaning text not null default 'compliance' check(answer_meaning in ('compliance','finding-status','reverse')),
  ud_reason text,
  evidence_reference text,
  sample_plan text,
  note text,
  created_by uuid not null references users(id),
  updated_at timestamptz not null default now(),
  foreign key(workspace_id,audit_run_id) references audit_runs(workspace_id,id) on delete restrict,
  unique(audit_run_id,source_question_id),
  unique(workspace_id,audit_run_id,source_question_id,id),
  check(answer<>'UD' or length(trim(coalesce(ud_reason,'')))>=3)
);

create table if not exists findings (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  audit_run_id uuid not null,
  source_question_id text not null,
  answer_id uuid not null,
  finding_text text not null check(length(trim(finding_text))>=3),
  evidence_reference text,
  owner_label text not null,
  due_date date not null,
  status text not null default 'open' check(status in ('open','action_submitted','recheck_failed','closed')),
  action_text text,
  action_evidence_reference text,
  recheck_due_date date,
  rechecked_by_label text,
  recheck_result text check(recheck_result in ('passed','failed')),
  recheck_evidence_reference text,
  closed_at timestamptz,
  closed_by uuid references users(id),
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  foreign key(workspace_id,audit_run_id,source_question_id,answer_id) references audit_answers(workspace_id,audit_run_id,source_question_id,id) on delete restrict,
  check(status<>'closed' or (recheck_result='passed' and closed_at is not null and length(trim(coalesce(recheck_evidence_reference,'')))>=3))
);

create table if not exists record_revisions (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references workspaces(id) on delete restrict,
  entity_type text not null,
  entity_id uuid not null,
  operation text not null check(operation in ('INSERT','UPDATE','VOID')),
  actor_id uuid not null references users(id),
  before_state jsonb,
  after_state jsonb,
  occurred_at timestamptz not null default now()
);
revoke update,delete on record_revisions from public;

create or replace function record_financial_revision()
returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  insert into record_revisions(workspace_id,entity_type,entity_id,operation,actor_id,before_state,after_state)
  values(coalesce(new.workspace_id,old.workspace_id),'financial_records',coalesce(new.id,old.id),
    case when new.voided_at is not null and old.voided_at is null then 'VOID' when tg_op='INSERT' then 'INSERT' else 'UPDATE' end,
    coalesce(new.created_by,old.created_by),case when tg_op='INSERT' then null else to_jsonb(old) end,case when tg_op='DELETE' then null else to_jsonb(new) end);
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;
drop trigger if exists financial_records_revision on financial_records;
create trigger financial_records_revision after insert or update on financial_records for each row execute function record_financial_revision();

create or replace function guard_financial_record()
returns trigger language plpgsql as $$
begin
  if tg_op='DELETE' then raise exception 'financial records cannot be deleted; use reasoned void'; end if;
  if old.status='closed' then raise exception 'closed records are immutable'; end if;
  if old.voided_at is not null then raise exception 'voided records are immutable'; end if;
  if new.workspace_id<>old.workspace_id or new.created_by<>old.created_by or new.created_at<>old.created_at then raise exception 'record identity is immutable'; end if;
  if old.voided_at is not null and new.voided_at is distinct from old.voided_at then raise exception 'voided records are immutable'; end if;
  return new;
end;
$$;
drop trigger if exists financial_records_guard on financial_records;
create trigger financial_records_guard before update or delete on financial_records for each row execute function guard_financial_record();

create or replace function prevent_closed_audit_mutation()
returns trigger language plpgsql as $$
begin
  if old.status='closed' then raise exception 'closed audit runs are immutable'; end if;
  if tg_op='DELETE' then raise exception 'audit runs cannot be deleted'; end if;
  return new;
end;
$$;
drop trigger if exists audit_runs_guard on audit_runs;
create trigger audit_runs_guard before update or delete on audit_runs for each row execute function prevent_closed_audit_mutation();

create or replace function prevent_revision_mutation()
returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
begin raise exception 'revision history is append-only'; end;
$$;
drop trigger if exists revisions_no_mutation on record_revisions;
create trigger revisions_no_mutation before update or delete on record_revisions for each row execute function prevent_revision_mutation();

create or replace function review_membership_request(target_user uuid, decision text, note text, reviewer uuid)
returns table(id uuid,email text,status text,reviewed_at timestamptz,reviewed_by uuid)
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if decision not in ('approved','rejected','suspended') then raise exception 'invalid decision'; end if;
  if not exists(select 1 from global_admins g join users u on u.id=g.user_id where g.user_id=reviewer and g.email='abdullahbozkir@gmail.com' and u.email=g.email and u.email_verified_at is not null and u.status='approved') then
    raise exception 'global administrator required' using errcode='42501';
  end if;
  return query update users u set status=decision,reviewed_at=now(),reviewed_by=reviewer,review_note=nullif(trim(note),'')
    where u.id=target_user and u.status='pending' and u.email_verified_at is not null
    returning u.id,u.email,u.status,u.reviewed_at,u.reviewed_by;
  if not found then raise exception 'membership request not found'; end if;
end;
$$;

revoke all on function record_membership_event() from public;
revoke all on function record_financial_revision() from public;
revoke all on function prevent_revision_mutation() from public;
revoke all on function review_membership_request(uuid,text,text,uuid) from public;
