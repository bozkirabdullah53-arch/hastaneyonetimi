-- Staff identities are scoped to one personnel row, never general workspace members.
create table if not exists operation_staff_access (
  staff_id uuid primary key references institution_staff(id) on delete restrict,
  workspace_id uuid not null references workspaces(id) on delete restrict,
  user_id uuid unique not null references users(id) on delete restrict,
  assignment_id uuid not null references institution_staff_assignments(id),
  permissions text[] not null check (permissions <@ array['tasks','ack','budget','income','expense','quality']::text[]
    and cardinality(permissions)>0),
  expires_at timestamptz,
  disabled boolean not null default false,
  generation integer not null default 1,
  revision integer not null default 1,
  managed_by uuid not null references users(id),
  updated_at timestamptz not null default now()
);
revoke all on operation_staff_access from public;

create table if not exists operation_staff_receipts (
  user_id uuid not null references operation_staff_access(user_id),
  task_id uuid not null references operation_tasks(id),
  task_version integer not null,
  seen_at timestamptz not null default now(),
  primary key(user_id,task_id,task_version)
);
revoke all on operation_staff_receipts from public;
