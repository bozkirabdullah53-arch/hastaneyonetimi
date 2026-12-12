-- Additive institution membership. Existing users, workspaces and records remain unchanged.
alter table workspace_members drop constraint if exists workspace_members_role_check;
alter table workspace_members add constraint workspace_members_role_check
  check(role in ('owner','hospital_director','editor','viewer'));

create table if not exists membership_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete restrict,
  workspace_id uuid not null references workspaces(id) on delete restrict,
  requested_role text not null default 'viewer' check(requested_role in ('hospital_director','editor','viewer')),
  status text not null default 'pending' check(status in ('pending','approved','rejected')),
  requested_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references users(id),
  review_note text,
  unique(user_id,workspace_id)
);
create index if not exists membership_requests_workspace_idx on membership_requests(workspace_id,status,requested_at);
revoke update,delete on membership_requests from public;

create or replace function review_membership_request(target_user uuid, decision text, note text, reviewer uuid)
returns table(id uuid,email text,status text,reviewed_at timestamptz,reviewed_by uuid)
language plpgsql security definer set search_path = pg_catalog, public as $$
declare req record; updated_user record;
begin
  if decision not in ('approved','rejected','suspended') then raise exception 'invalid decision'; end if;
  if not exists(select 1 from global_admins g join users u on u.id=g.user_id where g.user_id=reviewer and g.email='abdullahbozkir@gmail.com' and u.email=g.email and u.email_verified_at is not null and u.status='approved') then
    raise exception 'global administrator required' using errcode='42501';
  end if;
  select mr.* into req from membership_requests mr where mr.user_id=target_user and mr.status='pending' order by mr.requested_at limit 1 for update;
  update users u set status=decision,reviewed_at=now(),reviewed_by=reviewer,review_note=nullif(trim(note),'')
    where u.id=target_user and u.status='pending' and u.email_verified_at is not null
    returning u.id,u.email,u.status,u.reviewed_at,u.reviewed_by into updated_user;
  if not found then raise exception 'membership request not found'; end if;
  if req.id is not null then
    update membership_requests set status=case when decision='approved' then 'approved' else 'rejected' end,reviewed_at=now(),reviewed_by=reviewer,review_note=nullif(trim(note),'') where id=req.id;
    if decision='approved' then
      insert into workspace_members(workspace_id,user_id,role) values(req.workspace_id,target_user,req.requested_role)
      on conflict(workspace_id,user_id) do update set role=excluded.role;
    end if;
  end if;
  return query select updated_user.id,updated_user.email,updated_user.status,updated_user.reviewed_at,updated_user.reviewed_by;
end;
$$;
revoke all on function review_membership_request(uuid,text,text,uuid) from public;

create or replace function delete_workspace_audit_runs(p_workspace_id uuid,p_run_ids uuid[],p_actor uuid)
returns table(id uuid) language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if not exists(select 1 from workspace_members where workspace_id=p_workspace_id and user_id=p_actor and role in ('owner','hospital_director','editor')) then
    raise exception 'write_permission_required' using errcode='42501';
  end if;
  if p_run_ids is null or array_length(p_run_ids,1) is null then return; end if;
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
