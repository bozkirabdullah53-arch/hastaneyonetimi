-- Existing staff keep their permissions and gain no actions.
alter table operation_staff_access add column if not exists task_actions text[] not null default '{}'
  check (task_actions <@ array['comment','active','blocked','done']::text[]
    and (cardinality(task_actions)=0 or 'tasks'=any(permissions)));
