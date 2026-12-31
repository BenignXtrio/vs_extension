create table if not exists public.tool_permissions (
  user_id uuid not null,
  permission text not null,
  granted_at timestamptz not null default now(),
  primary key (user_id, permission)
);

create table if not exists public.used_approvals (
  id uuid primary key,
  expires_at timestamptz not null
);

create index if not exists used_approvals_expires_at_idx
  on public.used_approvals (expires_at);

insert into public.tool_permissions (user_id, permission)
select distinct c.user_id, p.permission
from public.gmail_connections c
cross join (
  values
    ('gmail.connect'),
    ('gmail.disconnect'),
    ('gmail.connections.read'),
    ('gmail.messages.search'),
    ('gmail.messages.read'),
    ('gmail.labels.read'),
    ('gmail.mailbox.sync')
) as p(permission)
on conflict do nothing;
