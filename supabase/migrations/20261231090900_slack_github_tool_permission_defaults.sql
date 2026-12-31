insert into public.tool_permissions (user_id, permission)
select distinct i.user_id, p.permission
from public.github_installations i
cross join (
  values
    ('github.connect'),
    ('github.disconnect'),
    ('github.connections.read'),
    ('github.repos.read'),
    ('github.events.read')
) as p(permission)
on conflict do nothing;

insert into public.tool_permissions (user_id, permission)
select distinct c.user_id, p.permission
from public.slack_connections c
cross join (
  values
    ('slack.connect'),
    ('slack.disconnect'),
    ('slack.connections.read'),
    ('slack.channels.read'),
    ('slack.messages.read')
) as p(permission)
on conflict do nothing;
