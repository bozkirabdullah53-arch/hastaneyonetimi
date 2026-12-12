-- Additive migration: existing accounts, financial records and audit data are retained.
alter table audit_runs add column if not exists archived_at timestamptz;
alter table audit_runs add column if not exists archived_by uuid references users(id);
alter table budgets add column if not exists archived_at timestamptz;
alter table budgets add column if not exists archived_by uuid references users(id);

create table if not exists audit_events (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references workspaces(id),
  audit_run_id uuid not null references audit_runs(id),
  actor_id uuid not null references users(id),
  event_type text not null,
  details jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default now()
);
revoke update,delete on audit_events from public;

create or replace function record_financial_revision()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  insert into record_revisions(workspace_id,entity_type,entity_id,operation,actor_id,before_state,after_state)
  values(new.workspace_id,'financial_records',new.id,
    case when tg_op='UPDATE' and new.voided_at is not null and old.voided_at is null then 'VOID' when tg_op='INSERT' then 'INSERT' else 'UPDATE' end,
    coalesce(nullif(current_setting('app.actor_id',true),'')::uuid,new.created_by),
    case when tg_op='INSERT' then null else to_jsonb(old) end,to_jsonb(new));
  return new;
end;
$$;

create or replace function record_membership_event()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if tg_op='INSERT' then
    insert into membership_events(actor_id,subject_user_id,action,note) values(new.reviewed_by,new.id,'submitted',new.review_note);
  else
    if old.email_verified_at is null and new.email_verified_at is not null then
      insert into membership_events(actor_id,subject_user_id,action,note) values(new.reviewed_by,new.id,'email_verified',new.review_note);
    end if;
    if old.status is distinct from new.status then
      insert into membership_events(actor_id,subject_user_id,action,note) values(new.reviewed_by,new.id,new.status,new.review_note);
    end if;
  end if;
  return new;
end;
$$;

create or replace function prevent_closed_audit_mutation()
returns trigger language plpgsql as $$
begin
  if tg_op='DELETE' then raise exception 'audit runs cannot be deleted; archive instead'; end if;
  if new.archived_at is not null and old.archived_at is null and
     (to_jsonb(new)-'archived_at'-'archived_by')=(to_jsonb(old)-'archived_at'-'archived_by') then return new; end if;
  if old.archived_at is not null then raise exception 'archived audit runs are immutable'; end if;
  if old.status='closed' then raise exception 'closed audit runs are immutable'; end if;
  return new;
end;
$$;

-- Preserve the existing API signature; archive instead of deleting rows and findings.
create or replace function delete_workspace_audit_runs(p_workspace_id uuid,p_run_ids uuid[],p_actor uuid)
returns table(id uuid) language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if not exists(select 1 from workspace_members where workspace_id=p_workspace_id and user_id=p_actor and role in ('owner','editor')) then
    raise exception 'write_permission_required' using errcode='42501';
  end if;
  return query with archived as (
    update audit_runs r set archived_at=now(),archived_by=p_actor
    where r.workspace_id=p_workspace_id and r.id=any(p_run_ids) and r.archived_at is null returning r.id
  ), logged as (
    insert into audit_events(workspace_id,audit_run_id,actor_id,event_type)
    select p_workspace_id,a.id,p_actor,'archived' from archived a returning audit_run_id
  ) select logged.audit_run_id from logged;
end;
$$;
revoke all on function delete_workspace_audit_runs(uuid,uuid[],uuid) from public;

create or replace function guard_financial_record()
returns trigger language plpgsql as $$
begin
  if tg_op='DELETE' then raise exception 'financial records cannot be deleted; use reasoned void'; end if;
  if old.status='closed' then raise exception 'closed records are immutable'; end if;
  if old.voided_at is not null then raise exception 'voided records are immutable'; end if;
  if new.workspace_id<>old.workspace_id or new.created_by<>old.created_by or new.created_at<>old.created_at then raise exception 'record identity is immutable'; end if;
  return new;
end;
$$;
create or replace function prevent_revision_mutation()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin raise exception 'revision history is append-only'; end;
$$;
