-- Link personnel metadata to existing user memberships without changing user or institution records.
create table if not exists workspace_staff_profiles (
  workspace_id uuid not null references workspaces(id) on delete restrict,
  user_id uuid not null references users(id) on delete restrict,
  title text,
  department text,
  phone text,
  employee_code text,
  national_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key(workspace_id,user_id)
);
create index if not exists workspace_staff_profiles_code_idx on workspace_staff_profiles(workspace_id,employee_code) where employee_code is not null;
revoke all on workspace_staff_profiles from public;
