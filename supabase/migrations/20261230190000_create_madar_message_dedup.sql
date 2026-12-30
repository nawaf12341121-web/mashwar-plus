create table if not exists public.madar_message_dedup (
  body_sha256 text primary key
    check (body_sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);

alter table public.madar_message_dedup enable row level security;
revoke all on table public.madar_message_dedup from anon, authenticated;
grant select, insert, update, delete on table public.madar_message_dedup to service_role;

create or replace function public.reserve_madar_message_dedup(p_body_sha256 text)
returns table (accepted boolean, reserved_at timestamptz)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_reserved_at timestamptz := clock_timestamp();
begin
  if p_body_sha256 is null or p_body_sha256 !~ '^[0-9a-f]{64}
    raise exception 'Invalid message digest';
  end if;

  insert into public.madar_message_dedup as existing (body_sha256, created_at)
  values (p_body_sha256, v_reserved_at)
  on conflict (body_sha256) do update
    set created_at = excluded.created_at
    where existing.created_at <= v_reserved_at - interval '5 minutes'
  returning created_at into reserved_at;

  accepted := reserved_at is not null;
  return next;
end;
$$;

revoke all on function public.reserve_madar_message_dedup(text) from public, anon, authenticated;
grant execute on function public.reserve_madar_message_dedup(text) to service_role;
 then
    raise exception 'Invalid message digest';
  end if;

  insert into public.madar_message_dedup as existing (body_sha256, created_at)
  values (p_body_sha256, v_reserved_at)
  on conflict (body_sha256) do update
    set created_at = excluded.created_at
    where existing.created_at <= v_reserved_at - interval '5 minutes'
  returning created_at into reserved_at;

  accepted := reserved_at is not null;
  return next;
end;
$$;

revoke all on function public.reserve_madar_message_dedup(text) from public, anon, authenticated;
grant execute on function public.reserve_madar_message_dedup(text) to service_role;
