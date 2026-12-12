-- 002: Login location/IP audit logs + safe global-admin user deletion

create table if not exists user_login_logs (
  id bigint generated always as identity primary key,
  user_id uuid not null references users(id) on delete cascade,
  ip_address text not null,
  location_label text,
  user_agent text,
  logged_in_at timestamptz not null default now()
);
create index if not exists user_login_logs_user_idx on user_login_logs(user_id, logged_in_at desc);

create or replace function guard_financial_record()
returns trigger language plpgsql as $$
begin
  if current_setting('app.admin_user_delete', true) = 'on' then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  if tg_op='DELETE' then raise exception 'financial records cannot be deleted; use reasoned void'; end if;
  if old.status='closed' then raise exception 'closed records are immutable'; end if;
  if old.voided_at is not null then raise exception 'voided records are immutable'; end if;
  if new.workspace_id<>old.workspace_id or new.created_by<>old.created_by or new.created_at<>old.created_at then raise exception 'record identity is immutable'; end if;
  return new;
end;
$$;

create or replace function prevent_closed_audit_mutation()
returns trigger language plpgsql as $$
begin
  if current_setting('app.admin_user_delete', true) = 'on' then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  if old.status='closed' then raise exception 'closed audit runs are immutable'; end if;
  if tg_op='DELETE' then raise exception 'audit runs cannot be deleted'; end if;
  return new;
end;
$$;

create or replace function prevent_revision_mutation()
returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if current_setting('app.admin_user_delete', true) = 'on' then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  raise exception 'revision history is append-only';
end;
$$;

create or replace function admin_delete_user(target_user uuid, actor uuid)
returns table(id uuid, email text)
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  target_email text;
begin
  if not exists(
    select 1 from global_admins g join users u on u.id=g.user_id
    where g.user_id=actor and lower(g.email)='abdullahbozkir@gmail.com'
      and lower(u.email)=lower(g.email) and u.email_verified_at is not null and u.status='approved'
  ) then
    raise exception 'global administrator required' using errcode='42501';
  end if;

  if target_user = actor then
    raise exception 'cannot delete global administrator';
  end if;

  select u.email into target_email from users u where u.id = target_user;
  if target_email is null then
    raise exception 'user not found';
  end if;
  if lower(target_email) = 'abdullahbozkir@gmail.com' or exists(select 1 from global_admins where user_id = target_user) then
    raise exception 'cannot delete global administrator';
  end if;

  perform set_config('app.admin_user_delete', 'on', true);

  delete from findings where workspace_id in (select w.id from workspaces w where w.created_by = target_user) or created_by = target_user;
  update findings set closed_by = null where closed_by = target_user;
  delete from audit_answers where workspace_id in (select w.id from workspaces w where w.created_by = target_user) or created_by = target_user;
  delete from audit_runs where workspace_id in (select w.id from workspaces w where w.created_by = target_user) or created_by = target_user;
  delete from budgets where workspace_id in (select w.id from workspaces w where w.created_by = target_user) or created_by = target_user;
  delete from financial_records where workspace_id in (select w.id from workspaces w where w.created_by = target_user) or created_by = target_user;
  delete from record_revisions where workspace_id in (select w.id from workspaces w where w.created_by = target_user) or actor_id = target_user;
  delete from workspaces where created_by = target_user;
  delete from membership_events where subject_user_id = target_user;
  update membership_events set actor_id = null where actor_id = target_user;
  update users set reviewed_by = null where reviewed_by = target_user;

  return query delete from users u where u.id = target_user returning u.id, u.email;
end;
$$;

revoke all on function admin_delete_user(uuid, uuid) from public;
