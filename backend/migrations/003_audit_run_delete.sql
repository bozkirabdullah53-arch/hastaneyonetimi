-- 003: Single and bulk audit run deletion scoped strictly to workspace owner/editor

create or replace function prevent_closed_audit_mutation()
returns trigger language plpgsql as $$
begin
  if current_setting('app.admin_user_delete', true) = 'on' or current_setting('app.audit_delete', true) = 'on' then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  if old.status='closed' then raise exception 'closed audit runs are immutable'; end if;
  if tg_op='DELETE' then raise exception 'audit runs cannot be deleted'; end if;
  return new;
end;
$$;

create or replace function delete_workspace_audit_runs(p_workspace_id uuid, p_run_ids uuid[], p_actor uuid)
returns table(id uuid)
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if not exists(
    select 1 from workspace_members
    where workspace_id = p_workspace_id and user_id = p_actor and role in ('owner', 'editor')
  ) then
    raise exception 'write_permission_required' using errcode = '42501';
  end if;

  if p_run_ids is null or array_length(p_run_ids, 1) is null then
    return;
  end if;

  perform set_config('app.audit_delete', 'on', true);

  delete from findings where workspace_id = p_workspace_id and audit_run_id = any(p_run_ids);
  delete from audit_answers where workspace_id = p_workspace_id and audit_run_id = any(p_run_ids);
  return query delete from audit_runs where workspace_id = p_workspace_id and audit_runs.id = any(p_run_ids) returning audit_runs.id;
end;
$$;

revoke all on function delete_workspace_audit_runs(uuid, uuid[], uuid) from public;
