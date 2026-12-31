create table public.mfa_backup_codes (
  user_id uuid not null references auth.users(id) on delete cascade,
  code_hash text not null,
  primary key (user_id, code_hash)
);

create table public.auth_rate_limits (
  key text primary key,
  window_start timestamptz not null default now(),
  count int not null default 1
);

create table public.security_audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid,
  action text not null,
  outcome text not null check (outcome in ('success','failure')),
  ip text,
  user_agent text
);

alter table public.mfa_backup_codes enable row level security;
alter table public.auth_rate_limits enable row level security;
alter table public.security_audit_log enable row level security;

revoke all on public.mfa_backup_codes, public.auth_rate_limits, public.security_audit_log
  from anon, authenticated;

create or replace function public.hit_rate_limit(p_key text, p_max int, p_window_seconds int)
returns boolean language sql security definer set search_path = '' as $$
  insert into public.auth_rate_limits as r (key) values (p_key)
  on conflict (key) do update set
    count = case
      when r.window_start < now() - make_interval(secs => p_window_seconds) then 1
      else r.count + 1
    end,
    window_start = case
      when r.window_start < now() - make_interval(secs => p_window_seconds) then now()
      else r.window_start
    end
  returning count <= p_max;
$$;

revoke all on function public.hit_rate_limit(text,int,int) from public, anon, authenticated;
grant execute on function public.hit_rate_limit(text,int,int) to service_role;

create or replace function public.mfa_satisfied()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
      or not exists (
        select 1
        from auth.mfa_factors f
        where f.user_id = auth.uid() and f.status = 'verified'
      );
$$;

revoke all on function public.mfa_satisfied() from public, anon;
grant execute on function public.mfa_satisfied() to authenticated;

create or replace function public.list_my_sessions()
returns table (id uuid, created_at timestamptz, last_used timestamptz, user_agent text, ip text)
language sql stable security definer set search_path = '' as $$
  select s.id,
         s.created_at,
         coalesce(s.refreshed_at at time zone 'utc', s.updated_at, s.created_at),
         s.user_agent,
         host(s.ip)
  from auth.sessions s
  where s.user_id = auth.uid() and public.mfa_satisfied()
  order by 3 desc;
$$;

create or replace function public.revoke_my_session(p_session_id uuid)
returns boolean language sql security definer set search_path = '' as $$
  with gone as (
    delete from auth.sessions
    where id = p_session_id
      and user_id = auth.uid()
      and public.mfa_satisfied()
    returning 1
  )
  select exists (select 1 from gone);
$$;

create or replace function public.session_is_active()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from auth.sessions s
    where s.id = (auth.jwt() ->> 'session_id')::uuid
      and s.user_id = auth.uid()
  );
$$;

revoke all on function public.list_my_sessions(), public.revoke_my_session(uuid), public.session_is_active()
  from public, anon;
grant execute on function public.list_my_sessions() to authenticated;
grant execute on function public.revoke_my_session(uuid) to authenticated;
grant execute on function public.session_is_active() to authenticated;

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'gmail_connections',
    'github_installations',
    'slack_connections',
    'radar_code_sessions',
    'github_push_events',
    'gmail_suggestion_cache',
    'slack_suggestion_cache',
    'tool_permissions',
    'used_approvals'
  ]
  loop
    if to_regclass(format('public.%I', table_name)) is not null then
      execute format('alter table public.%I enable row level security', table_name);
      execute format(
        'drop policy if exists "require 2fa and a live session" on public.%I',
        table_name
      );
      execute format(
        'create policy "require 2fa and a live session" on public.%I as restrictive for all to authenticated using (public.mfa_satisfied() and public.session_is_active()) with check (public.mfa_satisfied() and public.session_is_active())',
        table_name
      );
    end if;
  end loop;
end;
$$;
