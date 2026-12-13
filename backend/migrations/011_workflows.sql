-- Apply alongside the explicit runtime grants in init-runtime-role.sh.
revoke select,insert,update on institution_staff,institution_staff_assignments from public;

create table if not exists operation_links(
 workspace_id uuid references workspaces(id),
 staff_id uuid references institution_staff(id),
 user_id uuid references users(id),
 linked_by uuid not null references users(id),
 linked_at timestamptz not null default now(),
 primary key(workspace_id,staff_id),
 unique(workspace_id,user_id)
);
create table if not exists operation_targets(
 notice_id uuid primary key references operation_notices(id),
 workspace_id uuid not null,
 task_id uuid not null,
 foreign key(workspace_id,task_id) references operation_tasks(workspace_id,id)
);
revoke all on operation_targets from public;
create table if not exists operation_cases(
 workspace_id uuid not null,
 task_id uuid primary key,
 kind text not null check(kind in ('quality','document','risk','contract','maintenance','training','meeting','purchase','asset','survey','goal','approval')),
 finding_id uuid references findings(id),
 previous_id uuid references operation_cases(task_id),
 details jsonb not null,
 stage text not null default 'working' check(stage in ('working','review','returned','approved','archived')),
 version integer not null default 1,
 foreign key(workspace_id,task_id) references operation_tasks(workspace_id,id)
);
create unique index if not exists single_revision on operation_cases(previous_id) where previous_id is not null;
create index if not exists cases_workspace on operation_cases(workspace_id,kind,stage);
create table if not exists operation_steps(
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null,
 task_id uuid not null,
 actor uuid not null references users(id),
 event text not null,
 note text not null,
 recorded_at timestamptz not null default now(),
 foreign key(workspace_id,task_id) references operation_tasks(workspace_id,id)
);
create index if not exists steps_task on operation_steps(workspace_id,task_id,recorded_at);
create table if not exists operation_schedules(
 workspace_id uuid not null,
 task_id uuid primary key,
 parent_id uuid,
 depends_on uuid,
 repeat_days int check(repeat_days between 1 and 365),
 foreign key(workspace_id,task_id) references operation_tasks(workspace_id,id),
 foreign key(workspace_id,parent_id) references operation_tasks(workspace_id,id),
 foreign key(workspace_id,depends_on) references operation_tasks(workspace_id,id)
);
revoke all on operation_schedules from public;
revoke all on operation_cases,operation_links,operation_steps from public;
