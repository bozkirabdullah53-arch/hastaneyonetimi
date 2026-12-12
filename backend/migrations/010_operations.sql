create table if not exists operation_tasks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id),
  title text not null check(length(trim(title)) between 1 and 160),
  description text not null default '',
  priority text not null check(priority in ('low','normal','high','urgent')),
  status text not null default 'pending' check(status in ('pending','active','blocked','done','cancelled')),
  staff_id uuid references institution_staff(id),
  due_date date,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  completed_by uuid references users(id),
  version integer not null default 1,
  check ((status='done')=(completed_at is not null) and (status='done')=(completed_by is not null)),
  unique(workspace_id,id)
);
create index if not exists operation_due on operation_tasks(workspace_id,status,due_date);

create table if not exists operation_history (
  workspace_id uuid not null,
  task_id uuid not null,
  version integer not null,
  actor_id uuid not null references users(id),
  snapshot jsonb not null,
  created_at timestamptz not null default now(),
  foreign key(workspace_id,task_id) references operation_tasks(workspace_id,id),
  primary key(task_id,version)
);

create table if not exists operation_notices (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id),
  user_id uuid references users(id),
  kind text not null,
  title text not null,
  description text not null,
  priority text not null check(priority in ('low','normal','high','urgent')),
  page text not null,
  created_at timestamptz not null default now()
);
create index if not exists operation_inbox on operation_notices(workspace_id,user_id,created_at);
create table if not exists operation_reads (
  notice_id uuid references operation_notices(id),
  user_id uuid references users(id),
  read_at timestamptz not null default now(),
  primary key(notice_id,user_id)
);

create table if not exists operation_documents (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id),
  document_type text not null,
  record_type text not null,
  record_id uuid not null,
  file_name text not null,
  storage_key text not null unique,
  mime_type text not null,
  size_bytes bigint not null check(size_bytes>=0),
  document_date date not null,
  uploaded_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists operation_files on operation_documents(workspace_id,record_type,record_id);
revoke all on operation_tasks,operation_history,operation_notices,operation_reads,operation_documents from public;
