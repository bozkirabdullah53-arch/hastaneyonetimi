alter table institution_staff
  add column if not exists archived_at timestamptz,
  add column if not exists archive_changed_by uuid references users(id),
  add column if not exists archive_revision integer not null default 0;
