-- Additive staff directory for institution managers. Existing users and memberships remain unchanged.
create table if not exists institution_staff (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete restrict,
  national_id text,
  first_name text not null check(length(trim(first_name)) between 1 and 100),
  surname text not null check(length(trim(surname)) between 1 and 100),
  title text not null default '',
  department text not null default '',
  email text,
  phone text,
  employee_code text,
  source text not null default 'manual' check(source in ('manual','excel')),
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(workspace_id, national_id),
  unique(workspace_id, employee_code)
);
create index if not exists institution_staff_workspace_idx on institution_staff(workspace_id,surname,first_name);
revoke update,delete on institution_staff from public;
grant select,insert,update on institution_staff to public;
