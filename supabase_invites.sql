-- Apply after supabase_schema.sql. Long room IDs remain the canonical link.
begin;

alter table public.eat_rooms
  add column if not exists invite_code text,
  add column if not exists invite_expires_at timestamptz;

create unique index if not exists eat_rooms_invite_code_idx on public.eat_rooms (invite_code)
  where invite_code is not null;

create or replace function public.eat_assign_invite()
returns trigger language plpgsql set search_path = ''
as $$
declare
  slot integer;
  code text;
begin
  for attempt in 1..32 loop
    slot := floor(random() * 10000)::int;
    if not pg_try_advisory_xact_lock(492781, slot) then continue; end if;
    code := lpad(slot::text, 4, '0');
    update public.eat_rooms set invite_code = null, invite_expires_at = null
      where invite_code = code and invite_expires_at <= statement_timestamp();
    if not exists (select from public.eat_rooms where invite_code = code) then
      new.invite_code := code;
      new.invite_expires_at := statement_timestamp() + interval '24 hours';
      return new;
    end if;
  end loop;
  raise exception '邀请码暂时无法分配，请重新创建';
end
$$;

create or replace trigger eat_assign_invite before insert on public.eat_rooms
  for each row execute function public.eat_assign_invite();
revoke execute on function public.eat_assign_invite() from public, anon, authenticated;

create table if not exists public.eat_invite_attempts (
  requester text not null,
  minute timestamptz not null,
  attempts integer not null default 1,
  primary key (requester, minute)
);
alter table public.eat_invite_attempts enable row level security;
revoke all on public.eat_invite_attempts from public, anon, authenticated;

create or replace function public.eat_join_invite(
  p_action text, p_code text, p_actor text, p_secret text, p_data jsonb
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  long_code text;
  token_hash text;
  supplied_token text;
  requester_key text := p_data ->> 'invite_requester';
  bucket timestamptz := date_trunc('minute', statement_timestamp());
  attempt_count int;
begin
  select proxy_token_sha256 into token_hash from public.eat_room_api_settings where singleton;
  supplied_token := nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-ucl-room-token';
  if token_hash is null or token_hash is distinct from encode(sha256(convert_to(supplied_token, 'UTF8')), 'hex') then
    raise exception using errcode = 'PT403', message = '请通过饭局网站访问房间';
  end if;
  if p_action is distinct from 'join' or p_code is null or p_code !~ '^[0-9]{4}$'
    or requester_key is null or requester_key !~ '^[a-f0-9]{64}$' then
    raise exception '邀请码格式不正确';
  end if;

  insert into public.eat_invite_attempts as counters (requester, minute) values (requester_key, bucket)
  on conflict (requester, minute) do update set attempts = counters.attempts + 1
  returning attempts into attempt_count;
  if attempt_count > 12 then
    return jsonb_build_object('error', '尝试次数过多，请稍后再试。', 'status', 429);
  end if;
  if random() < 0.02 then
    delete from public.eat_invite_attempts where minute < bucket - interval '1 day';
  end if;

  select room_code into long_code from public.eat_rooms
    where invite_code = p_code and invite_expires_at > statement_timestamp();
  if not found then return jsonb_build_object('error', '邀请码不存在或已过期。', 'status', 404); end if;
  begin
    return public.eat_room('join', long_code, p_actor, p_secret, p_data - 'invite_requester');
  exception when raise_exception then
    return jsonb_build_object('error', SQLERRM, 'status', 400);
  end;
end
$$;

revoke execute on function public.eat_join_invite(text,text,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.eat_join_invite(text,text,text,text,jsonb) to anon, authenticated;
notify pgrst, 'reload schema';
commit;
select 'four_digit_invites_enabled' as status;
