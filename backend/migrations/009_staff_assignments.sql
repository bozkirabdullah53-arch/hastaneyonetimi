-- Additive staff responsibilities and one-time temporary access credentials.
create table if not exists institution_staff_assignments (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references institution_staff(id) on delete restrict,
  workspace_id uuid not null references workspaces(id) on delete restrict,
  assignment_key text not null,
  assignment_label text not null,
  assigned_by uuid not null references users(id),
  assigned_at timestamptz not null default now(),
  revoked_at timestamptz,
  unique(staff_id, assignment_key)
);
alter table institution_staff add column if not exists temporary_password_hash text;
alter table institution_staff add column if not exists temporary_password_issued_at timestamptz;
create index if not exists institution_staff_assignments_workspace_idx on institution_staff_assignments(workspace_id, revoked_at);
revoke all on institution_staff_assignments from public;
revoke all on institution_staff from public;
grant select,insert,update on institution_staff, institution_staff_assignments to public;
