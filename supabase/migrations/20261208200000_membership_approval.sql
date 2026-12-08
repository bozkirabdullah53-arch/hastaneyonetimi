create table if not exists public.workspaces (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null unique references auth.users(id) on delete restrict,
  institution_name text not null check (length(trim(institution_name)) between 2 and 200),
  institution_type text not null,
  fiscal_year smallint not null check (fiscal_year between 2000 and 2200),
  currency char(3) not null default 'TRY' check (currency = 'TRY'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.membership_requests (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  first_name text not null check (length(trim(first_name)) between 1 and 80),
  surname text not null check (length(trim(surname)) between 1 and 100),
  status text not null default 'pending' check (status in ('pending','approved','rejected','suspended')),
  requested_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id),
  review_note text,
  check ((status='pending' and reviewed_at is null and reviewed_by is null) or status<>'pending')
);

create table if not exists public.global_admins (
  user_id uuid primary key references auth.users(id) on delete restrict,
  email text not null unique,
  created_at timestamptz not null default now()
);

create or replace function public.is_global_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.global_admins a
    join auth.users u on u.id=a.user_id
    where a.user_id=auth.uid()
      and lower(a.email)='abdullahbozkir@gmail.com'
      and lower(u.email)=lower(a.email)
      and u.email_confirmed_at is not null
      and coalesce(auth.jwt()->>'aal','aal1')='aal2'
  );
$$;

create or replace function public.current_membership_status()
returns text language sql stable security definer set search_path = '' as $$
  select case
    when public.is_global_admin() then 'approved'
    else (select r.status from public.membership_requests r where r.user_id=auth.uid())
  end;
$$;

create or replace function public.submit_membership_request()
returns public.membership_requests
language plpgsql security definer set search_path = '' as $$
declare created public.membership_requests;
declare metadata jsonb;
begin
  if auth.uid() is null then raise exception 'authentication required' using errcode='28000'; end if;
  metadata := coalesce(auth.jwt()->'user_metadata','{}'::jsonb);
  insert into public.membership_requests(user_id,email,first_name,surname)
  values(auth.uid(),lower(auth.jwt()->>'email'),trim(metadata->>'first_name'),trim(metadata->>'surname'))
  on conflict(user_id) do nothing
  returning * into created;
  if created.user_id is null then select * into created from public.membership_requests where user_id=auth.uid(); end if;
  return created;
end;
$$;

create or replace function public.review_membership_request(target_user uuid, decision text, note text default null)
returns public.membership_requests
language plpgsql security definer set search_path = '' as $$
declare reviewed public.membership_requests;
begin
  if not public.is_global_admin() then raise exception 'global administrator required' using errcode='42501'; end if;
  if decision not in ('approved','rejected','suspended') then raise exception 'invalid membership decision' using errcode='22023'; end if;
  update public.membership_requests
    set status=decision,reviewed_at=now(),reviewed_by=auth.uid(),review_note=nullif(trim(note),'')
    where user_id=target_user and status in ('pending','approved')
    returning * into reviewed;
  if reviewed.user_id is null then raise exception 'membership request not found' using errcode='P0002'; end if;
  return reviewed;
end;
$$;

create or replace function public.bootstrap_global_admin()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if lower(new.email)='abdullahbozkir@gmail.com' and new.email_confirmed_at is not null then
    insert into public.global_admins(user_id,email)
    values(new.id,lower(new.email))
    on conflict(user_id) do update set email=excluded.email;
    insert into public.membership_requests(user_id,email,first_name,surname,status,reviewed_at,review_note)
    values(new.id,lower(new.email),coalesce(new.raw_user_meta_data->>'first_name','Abdullah'),coalesce(new.raw_user_meta_data->>'surname','Bozkır'),'approved',now(),'Global yönetici seed hesabı')
    on conflict(user_id) do update set status='approved';
  else
    insert into public.membership_requests(user_id,email,first_name,surname,status)
    values(new.id,lower(new.email),coalesce(new.raw_user_meta_data->>'first_name',''),coalesce(new.raw_user_meta_data->>'surname',''),'pending')
    on conflict(user_id) do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists auth_user_membership_bootstrap on auth.users;
create trigger auth_user_membership_bootstrap after insert or update of email_confirmed_at on auth.users
for each row execute function public.bootstrap_global_admin();

insert into public.global_admins(user_id,email)
select id,lower(email) from auth.users
where lower(email)='abdullahbozkir@gmail.com' and email_confirmed_at is not null
on conflict(user_id) do update set email=excluded.email;

insert into public.membership_requests(user_id,email,first_name,surname,status,reviewed_at,review_note)
select u.id,lower(u.email),coalesce(u.raw_user_meta_data->>'first_name','Abdullah'),coalesce(u.raw_user_meta_data->>'surname','Bozkır'),'approved',now(),'Global yönetici seed hesabı'
from auth.users u
where lower(u.email)='abdullahbozkir@gmail.com' and u.email_confirmed_at is not null
on conflict(user_id) do update set status='approved',reviewed_at=now(),review_note='Global yönetici seed hesabı';

insert into public.membership_requests(user_id,email,first_name,surname,status)
select u.id,lower(u.email),trim(coalesce(u.raw_user_meta_data->>'first_name','')),trim(coalesce(u.raw_user_meta_data->>'surname','')),'pending'
from auth.users u
where lower(u.email)<>'abdullahbozkir@gmail.com'
  and not exists(select 1 from public.membership_requests r where r.user_id=u.id)
  and length(trim(coalesce(u.raw_user_meta_data->>'first_name',''))) between 1 and 80
  and length(trim(coalesce(u.raw_user_meta_data->>'surname',''))) between 1 and 100;

create table if not exists public.financial_records (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  period_month date not null check (extract(day from period_month) = 1),
  event_type text not null check (event_type in ('Gelir','Gider')),
  category text not null check (length(trim(category)) between 1 and 160),
  subcategory text,
  amount numeric(18,2) not null check (amount > 0),
  source text not null check (source in ('Manuel giriş','CSV içe aktarma','Onaylı içe aktarma')),
  unit_name text not null,
  measurement_basis text not null default 'accrual' check (measurement_basis in ('accrual','cash')),
  source_reference text,
  status text not null default 'draft' check (status in ('draft','reviewed','closed','voided')),
  void_reason text,
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint financial_records_workspace_id_id_unique unique (workspace_id, id)
);

create index if not exists financial_records_workspace_period_idx
  on public.financial_records(workspace_id, period_month, event_type);

create table if not exists public.budgets (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  period_month date not null check (extract(day from period_month) = 1),
  category text not null,
  amount numeric(18,2) not null check (amount >= 0),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  constraint budgets_workspace_id_id_unique unique (workspace_id, id)
);

create table if not exists public.audit_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  source_id text not null,
  template_version text not null,
  department text not null,
  scope text not null,
  fieldwork_date date not null,
  recorded_at timestamptz not null default now(),
  inspector_label text not null,
  status text not null default 'draft' check (status in ('draft','in_progress','review','closed')),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  constraint audit_runs_workspace_id_id_unique unique (workspace_id, id)
);

create table if not exists public.audit_answers (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  audit_run_id uuid not null,
  source_question_id text not null,
  answer text not null check (answer in ('Evet','Hayır','UD')),
  ud_reason text,
  evidence_reference text,
  sample_plan text,
  note text,
  answer_meaning text not null default 'compliance' check (answer_meaning in ('compliance','finding-status','reverse')),
  created_by uuid not null default auth.uid() references auth.users(id),
  updated_at timestamptz not null default now(),
  foreign key (workspace_id, audit_run_id) references public.audit_runs(workspace_id, id) on delete cascade,
  constraint audit_answers_workspace_run_id_unique unique (workspace_id,audit_run_id,id),
  constraint audit_answers_workspace_run_question_id_unique unique (workspace_id,audit_run_id,source_question_id,id),
  unique (audit_run_id, source_question_id),
  check (answer <> 'UD' or length(trim(coalesce(ud_reason,''))) >= 3)
);

create table if not exists public.findings (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  audit_run_id uuid not null,
  source_question_id text not null,
  audit_answer_id uuid not null,
  finding_text text not null check (length(trim(finding_text)) >= 3),
  evidence_reference text,
  owner_label text not null,
  due_date date not null,
  status text not null default 'open' check (status in ('open','action_submitted','recheck_failed','closed')),
  action_text text,
  action_evidence_reference text,
  recheck_due_date date,
  rechecked_by_label text,
  recheck_result text check (recheck_result in ('passed','failed')),
  recheck_evidence_reference text,
  closed_at timestamptz,
  closed_by uuid references auth.users(id),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  foreign key (workspace_id, audit_run_id) references public.audit_runs(workspace_id, id) on delete cascade,
  foreign key (workspace_id,audit_run_id,audit_answer_id)
    references public.audit_answers(workspace_id,audit_run_id,id) on delete cascade,
  foreign key (workspace_id,audit_run_id,source_question_id,audit_answer_id)
    references public.audit_answers(workspace_id,audit_run_id,source_question_id,id) on delete cascade,
  check (status <> 'closed' or (recheck_result = 'passed' and closed_at is not null and length(trim(coalesce(recheck_evidence_reference,''))) >= 3))
);

create table if not exists public.audit_events (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  actor_id uuid not null default auth.uid() references auth.users(id),
  entity_type text not null,
  entity_id uuid not null,
  action text not null,
  before_state jsonb,
  after_state jsonb,
  occurred_at timestamptz not null default now()
);

create table if not exists public.record_revisions (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  entity_type text not null,
  entity_id uuid not null,
  operation text not null check (operation in ('INSERT','UPDATE','DELETE')),
  actor_id uuid not null default auth.uid() references auth.users(id),
  before_state jsonb,
  after_state jsonb,
  occurred_at timestamptz not null default now()
);

create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create or replace function public.capture_record_revision()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  old_data jsonb;
  new_data jsonb;
  row_workspace uuid;
  row_id uuid;
  row_actor uuid;
begin
  if tg_op <> 'INSERT' then old_data := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then new_data := to_jsonb(new); end if;
  row_workspace := coalesce((new_data->>'workspace_id')::uuid,(old_data->>'workspace_id')::uuid);
  row_id := coalesce((new_data->>'id')::uuid,(old_data->>'id')::uuid);
  row_actor := coalesce((new_data->>'created_by')::uuid,(old_data->>'created_by')::uuid,auth.uid());
  insert into public.record_revisions(workspace_id,entity_type,entity_id,operation,actor_id,before_state,after_state)
  values(row_workspace,tg_table_name,row_id,tg_op,row_actor,old_data,new_data);
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

create or replace function public.reject_closed_period_mutation()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'financial records cannot be deleted; void them with a reason' using errcode='55000'; end if;
  if old.status = 'closed' then raise exception 'closed records require correction workflow' using errcode='55000'; end if;
  return new;
end;
$$;

create or replace function public.reject_closed_audit_mutation()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if old.status = 'closed' then raise exception 'closed audit runs are immutable' using errcode='55000'; end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

create or replace function public.protect_row_identity()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.workspace_id is distinct from old.workspace_id
    or new.created_by is distinct from old.created_by
    or new.created_at is distinct from old.created_at then
    raise exception 'workspace and creator identity are immutable' using errcode='42501';
  end if;
  return new;
end;
$$;

drop trigger if exists workspaces_touch_updated_at on public.workspaces;
create trigger workspaces_touch_updated_at before update on public.workspaces
for each row execute function public.touch_updated_at();

drop trigger if exists financial_records_touch_updated_at on public.financial_records;
create trigger financial_records_touch_updated_at before update on public.financial_records
for each row execute function public.touch_updated_at();

create trigger financial_records_capture_revision after insert or update or delete on public.financial_records
for each row execute function public.capture_record_revision();
create trigger financial_records_reject_closed before update or delete on public.financial_records
for each row execute function public.reject_closed_period_mutation();
create trigger budgets_capture_revision after insert or update or delete on public.budgets
for each row execute function public.capture_record_revision();
create trigger audit_runs_capture_revision after insert or update or delete on public.audit_runs
for each row execute function public.capture_record_revision();
create trigger audit_runs_reject_closed before update or delete on public.audit_runs
for each row execute function public.reject_closed_audit_mutation();
create trigger audit_answers_capture_revision after insert or update or delete on public.audit_answers
for each row execute function public.capture_record_revision();
create trigger findings_capture_revision after insert or update or delete on public.findings
for each row execute function public.capture_record_revision();

create trigger financial_records_protect_identity before update on public.financial_records
for each row execute function public.protect_row_identity();
create trigger budgets_protect_identity before update on public.budgets
for each row execute function public.protect_row_identity();
create trigger audit_runs_protect_identity before update on public.audit_runs
for each row execute function public.protect_row_identity();
create trigger audit_answers_protect_identity before update on public.audit_answers
for each row execute function public.protect_row_identity();
create trigger findings_protect_identity before update on public.findings
for each row execute function public.protect_row_identity();

create or replace function public.create_private_workspace(
  p_institution_name text,
  p_institution_type text,
  p_fiscal_year smallint
) returns public.workspaces
language plpgsql
security invoker
set search_path = ''
as $$
declare created public.workspaces;
begin
  if auth.uid() is null then raise exception 'authentication required' using errcode='28000'; end if;
  if coalesce(auth.jwt()->>'aal','aal1') <> 'aal2' then raise exception 'mfa required' using errcode='42501'; end if;
  if public.current_membership_status() <> 'approved' then raise exception 'membership approval required' using errcode='42501'; end if;
  insert into public.workspaces(owner_id,institution_name,institution_type,fiscal_year)
  values(auth.uid(),trim(p_institution_name),p_institution_type,p_fiscal_year)
  returning * into created;
  return created;
end;
$$;

create or replace function public.user_owns_workspace(target_workspace uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt()->>'aal','aal1')='aal2'
    and exists(select 1 from public.workspaces w where w.id=target_workspace and w.owner_id=auth.uid());
$$;
revoke all on function public.user_owns_workspace(uuid) from public, anon;
grant execute on function public.user_owns_workspace(uuid) to authenticated;
revoke all on function public.capture_record_revision() from public, anon, authenticated;
revoke all on function public.bootstrap_global_admin() from public, anon, authenticated;
revoke all on function public.submit_membership_request() from public, anon;
revoke all on function public.review_membership_request(uuid,text,text) from public, anon;
revoke all on function public.is_global_admin() from public, anon;
revoke all on function public.current_membership_status() from public, anon;

create or replace function public.void_financial_record(target_id uuid, reason text)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if length(trim(coalesce(reason,''))) < 5 then raise exception 'a void reason of at least five characters is required' using errcode='22023'; end if;
  update public.financial_records
    set status='voided',void_reason=trim(reason),updated_at=now()
    where id=target_id and status <> 'closed' and public.user_owns_workspace(workspace_id);
  if not found then raise exception 'record not found, closed, or not accessible' using errcode='P0002'; end if;
end;
$$;

alter table public.workspaces enable row level security;
alter table public.membership_requests enable row level security;
alter table public.global_admins enable row level security;
alter table public.financial_records enable row level security;
alter table public.budgets enable row level security;
alter table public.audit_runs enable row level security;
alter table public.audit_answers enable row level security;
alter table public.findings enable row level security;
alter table public.audit_events enable row level security;
alter table public.record_revisions enable row level security;

create policy workspaces_select_owner on public.workspaces for select to authenticated using (owner_id=auth.uid() and coalesce(auth.jwt()->>'aal','aal1')='aal2');
create policy workspaces_insert_owner on public.workspaces for insert to authenticated with check (owner_id=auth.uid() and coalesce(auth.jwt()->>'aal','aal1')='aal2' and public.current_membership_status()='approved');
create policy workspaces_update_owner on public.workspaces for update to authenticated using (owner_id=auth.uid() and coalesce(auth.jwt()->>'aal','aal1')='aal2' and public.current_membership_status()='approved') with check (owner_id=auth.uid() and coalesce(auth.jwt()->>'aal','aal1')='aal2' and public.current_membership_status()='approved');

create policy membership_request_select_self_or_admin on public.membership_requests for select to authenticated
  using (user_id=auth.uid() or public.is_global_admin());
create policy global_admin_select_self on public.global_admins for select to authenticated
  using (user_id=auth.uid() and coalesce(auth.jwt()->>'aal','aal1')='aal2');

create policy financial_records_owner_all on public.financial_records for all to authenticated
  using (public.user_owns_workspace(workspace_id) and public.current_membership_status()='approved') with check (public.user_owns_workspace(workspace_id) and public.current_membership_status()='approved');
create policy budgets_owner_all on public.budgets for all to authenticated
  using (public.user_owns_workspace(workspace_id) and public.current_membership_status()='approved') with check (public.user_owns_workspace(workspace_id) and public.current_membership_status()='approved');
create policy audit_runs_owner_all on public.audit_runs for all to authenticated
  using (public.user_owns_workspace(workspace_id) and public.current_membership_status()='approved') with check (public.user_owns_workspace(workspace_id) and public.current_membership_status()='approved');
create policy audit_answers_owner_all on public.audit_answers for all to authenticated
  using (public.user_owns_workspace(workspace_id) and public.current_membership_status()='approved') with check (public.user_owns_workspace(workspace_id) and public.current_membership_status()='approved');
create policy findings_owner_all on public.findings for all to authenticated
  using (public.user_owns_workspace(workspace_id) and public.current_membership_status()='approved') with check (public.user_owns_workspace(workspace_id) and public.current_membership_status()='approved');
create policy audit_events_select_owner on public.audit_events for select to authenticated
  using (public.user_owns_workspace(workspace_id) and public.current_membership_status()='approved');
create policy audit_events_insert_owner on public.audit_events for insert to authenticated
  with check (actor_id=auth.uid() and public.user_owns_workspace(workspace_id) and public.current_membership_status()='approved');
create policy record_revisions_select_owner on public.record_revisions for select to authenticated
  using (public.user_owns_workspace(workspace_id) and public.current_membership_status()='approved');

revoke all on public.workspaces,public.financial_records,public.budgets,public.audit_runs,public.audit_answers,public.findings,public.audit_events,public.record_revisions from anon;
revoke all on public.membership_requests,public.global_admins from anon;
grant select,insert,update on public.workspaces to authenticated;
grant select on public.membership_requests,public.global_admins to authenticated;
grant select,insert,update on public.financial_records,public.budgets,public.audit_runs,public.audit_answers,public.findings to authenticated;
grant select,insert on public.audit_events to authenticated;
grant select on public.record_revisions to authenticated;
grant usage,select on sequence public.audit_events_id_seq to authenticated;
grant execute on function public.create_private_workspace(text,text,smallint) to authenticated;
grant execute on function public.void_financial_record(uuid,text) to authenticated;
grant execute on function public.current_membership_status() to authenticated;
grant execute on function public.submit_membership_request() to authenticated;
grant execute on function public.review_membership_request(uuid,text,text) to authenticated;
grant execute on function public.is_global_admin() to authenticated;

create or replace function public.reject_audit_event_mutation()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'audit events are append-only' using errcode='42501';
end;
$$;
create trigger audit_events_no_update before update or delete on public.audit_events
for each row execute function public.reject_audit_event_mutation();
