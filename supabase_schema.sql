-- UCL 饭局：公开 API 仅提供按房间授权的操作。
begin;

create table if not exists public.eat_rooms (
  room_code text primary key,
  status text not null default 'lobby',
  host_id text not null,
  round int not null default 1,
  filters jsonb not null default '{}'::jsonb,
  participants jsonb not null default '{}'::jsonb,
  candidate_ids jsonb not null default '[]'::jsonb,
  seen_ids jsonb not null default '[]'::jsonb,
  votes jsonb not null default '{}'::jsonb,
  result jsonb,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

alter table public.eat_rooms
  add column if not exists participant_keys jsonb not null default '{}'::jsonb,
  add column if not exists revision integer not null default 0;

alter table public.eat_rooms enable row level security;
revoke all on public.eat_rooms from public, anon, authenticated;
drop policy if exists "Allow public read eat_rooms" on public.eat_rooms;
drop policy if exists "Allow public insert eat_rooms" on public.eat_rooms;
drop policy if exists "Allow public update eat_rooms" on public.eat_rooms;

create table if not exists public.eat_room_api_settings (
  singleton boolean primary key default true check (singleton),
  proxy_token_sha256 text not null,
  require_proxy boolean not null default false
);

alter table public.eat_room_api_settings enable row level security;
revoke all on public.eat_room_api_settings from public, anon, authenticated;

create or replace function public.eat_draw(pool text[])
returns jsonb
language plpgsql
volatile
set search_path = ''
as $$
declare
  pool_size int := cardinality(pool);
  upper_bound bigint;
  bytes bytea;
  ticket bigint;
  slot int;
begin
  if coalesce(pool_size, 0) < 2 then return null; end if;
  upper_bound := (4294967296::bigint / pool_size) * pool_size;
  loop
    -- The first four UUID bytes are random. Reject the partial block for equal-sized buckets.
    bytes := uuid_send(gen_random_uuid());
    ticket := get_byte(bytes, 0)::bigint * 16777216
      + get_byte(bytes, 1) * 65536 + get_byte(bytes, 2) * 256 + get_byte(bytes, 3);
    exit when ticket < upper_bound;
  end loop;
  slot := (ticket % pool_size)::int + 1;
  return jsonb_build_object('ticket', ticket, 'slot', slot, 'size', pool_size, 'winnerId', pool[slot]);
end
$$;

revoke execute on function public.eat_draw(text[]) from public, anon, authenticated;

create or replace function public.eat_result(candidates jsonb, ballots jsonb)
returns jsonb
language sql
volatile
set search_path = ''
as $$
  with counts as (
    select c.id, c.position,
      count(*) filter (where v.ballot ->> c.id = 'like') as likes,
      count(*) filter (where v.ballot ->> c.id = 'pass') as passes
    from jsonb_array_elements_text(candidates) with ordinality as c(id, position)
    cross join jsonb_each(ballots) as v(id, ballot)
    group by c.id, c.position
  ), results as (
    select jsonb_agg(jsonb_build_object('id', id, 'likeCount', likes,
      'passCount', passes) order by position) as stats,
      array_agg(id order by position) filter (where passes = 0 and likes > 0) as survivors,
      (array_agg(id order by passes, likes desc, position))[1] as compromise
    from counts
  ), drawn as materialized (
    select *, public.eat_draw(survivors) as draw from results
  )
  select jsonb_build_object(
    'mode', case cardinality(survivors)
      when 1 then 'unanimous_single'
      else case when survivors is null then 'no_intersection' else 'unanimous_random' end
    end,
    'winnerId', coalesce(draw ->> 'winnerId', survivors[1]),
    'compromiseId', case when survivors is null then compromise end,
    'survivorIds', coalesce(to_jsonb(survivors), '[]'::jsonb),
    'stats', coalesce(stats, '[]'::jsonb)
  ) || case when draw is null then '{}'::jsonb else jsonb_build_object('draw', draw) end
  from drawn
$$;

revoke execute on function public.eat_result(jsonb, jsonb) from public, anon, authenticated;

create or replace function public.eat_advance(current_room public.eat_rooms)
returns public.eat_rooms
language plpgsql
volatile
set search_path = ''
as $$
declare
  top_ids text[];
  tally jsonb;
  draw jsonb;
begin
  if current_room.status = 'final_voting' then
    with totals as (
      select c.id, c.position, count(*) filter (where v.ballot ->> 'choice' = c.id) as likes
      from jsonb_array_elements_text(current_room.candidate_ids) with ordinality as c(id, position)
      cross join jsonb_each(current_room.votes) as v(id, ballot)
      group by c.id, c.position
    )
    select array_agg(id order by position) filter (where likes = (select max(likes) from totals)),
      jsonb_agg(jsonb_build_object('id', id, 'likeCount', likes) order by likes desc, position)
    into top_ids, tally from totals;
    draw := public.eat_draw(top_ids);
    current_room.result := jsonb_build_object(
      'mode', case cardinality(top_ids) when 1 then 'favorite' else 'favorite_tie' end,
      'winnerId', coalesce(draw ->> 'winnerId', top_ids[1]),
      'survivorIds', to_jsonb(top_ids), 'stats', tally
    ) || case when draw is null then '{}'::jsonb else jsonb_build_object('draw', draw) end;
  else
    current_room.result := public.eat_result(current_room.candidate_ids, current_room.votes);
    if current_room.status = 'screening' and jsonb_array_length(current_room.result -> 'survivorIds') > 1 then
      current_room.status := 'final_voting';
      current_room.round := current_room.round + 1;
      current_room.candidate_ids := current_room.result -> 'survivorIds';
      current_room.votes := '{}'::jsonb;
      current_room.result := null;
      return current_room;
    end if;
  end if;
  current_room.status := 'revealed';
  return current_room;
end
$$;

revoke execute on function public.eat_advance(public.eat_rooms) from public, anon, authenticated;

create or replace function public.eat_room(
  p_action text, p_code text, p_actor text, p_secret text, p_data jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  room public.eat_rooms%rowtype;
  actor_key text;
  member jsonb;
  response_votes jsonb;
  required_token_hash text;
  request_token text;
  target int;
begin
  select proxy_token_sha256 into required_token_hash
    from public.eat_room_api_settings where singleton and require_proxy;
  if required_token_hash is not null then
    request_token := nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-ucl-room-token';
    if required_token_hash is distinct from encode(sha256(convert_to(request_token, 'UTF8')), 'hex') then
      raise exception using errcode = 'PT403', message = '请通过饭局网站访问房间';
    end if;
  end if;

  if p_code is null or p_code !~ '^[a-f0-9]{16}$'
    or p_actor is null or p_actor !~ '^u_[a-z0-9_]{2,64}$'
    or p_secret is null or p_secret !~ '^[a-f0-9]{32}$'
    or p_data is null or jsonb_typeof(p_data) <> 'object'
    or length(p_data::text) > 12000
  then
    raise exception '房间号或请求信息格式不正确';
  end if;
  actor_key := encode(sha256(convert_to(p_secret, 'UTF8')), 'hex');

  if p_action in ('create', 'join', 'profile') then
    if jsonb_typeof(p_data -> 'dietary') is distinct from 'array'
      or length(coalesce(p_data ->> 'name', '')) not between 1 and 32
      or length(coalesce(p_data ->> 'avatar', '')) not between 1 and 16
    then
      raise exception '昵称或忌口格式不正确';
    end if;
    member := jsonb_build_object(
      'uid', p_actor, 'name', p_data ->> 'name', 'avatar', p_data ->> 'avatar',
      'dietary', jsonb_path_query_array(p_data -> 'dietary', '$[*] ? (
        @ == "no_spicy" || @ == "no_seafood" || @ == "no_beef" ||
        @ == "halal_no_pork" || @ == "vegetarian"
      )'),
      'taste', coalesce((
        select jsonb_object_agg(feature, score)
        from jsonb_each(case when jsonb_typeof(p_data -> 'taste') = 'object'
          then p_data -> 'taste' else '{}'::jsonb end) as features(feature, score)
        where feature in ('cuisine_noodles', 'cuisine_chinese_stirfry', 'cuisine_japanese', 'cuisine_korean',
          'cuisine_southeast_asian', 'cuisine_western', 'noodles', 'fast_serve', 'hot_soup', 'rice_curry',
          'spicy', 'healthy')
          and jsonb_typeof(score) = 'number' and score between '-16'::jsonb and '16'::jsonb
      ), '{}'::jsonb)
    );
  end if;

  if p_action = 'create' then
    if jsonb_typeof(p_data -> 'filters') is distinct from 'object' then
      raise exception '房间筛选条件格式不正确';
    end if;
    insert into public.eat_rooms (room_code, host_id, filters, participants, participant_keys)
    values (p_code, p_actor, p_data -> 'filters', jsonb_build_object(p_actor, member),
      jsonb_build_object(p_actor, actor_key))
    returning * into room;
  elsif p_action = 'read' then
    select * into room from public.eat_rooms
      where room_code = p_code and participant_keys ->> p_actor = actor_key
      and updated_at >= now() - interval '7 days';
    if not found then
      raise exception '房间不存在、已过期或尚未加入';
    end if;
  else
    select * into room from public.eat_rooms where room_code = p_code
      and updated_at >= now() - interval '7 days' for update;
    if not found then
      raise exception '房间不存在或已过期';
    end if;
    if p_action = 'join' and not (room.participant_keys ? p_actor) then
      if room.status = 'final_voting' then
        raise exception '初筛已结束，当前只有初筛成员可以参加最终投票';
      end if;
      room.participant_keys := room.participant_keys || jsonb_build_object(p_actor, actor_key);
    elsif room.participant_keys ->> p_actor is distinct from actor_key then
      raise exception '当前浏览器没有该成员的房间权限';
    end if;

    case p_action
      when 'join', 'profile' then
        room.participants := room.participants || jsonb_build_object(p_actor, member);
      when 'deal', 'screen' then
        if room.host_id <> p_actor or room.status not in ('lobby', 'revealed') then
          raise exception '只有房主可以开始新一轮盲投';
        end if;
        if p_data -> 'revision' is distinct from to_jsonb(room.revision) then
          raise exception '房间成员或筛选已更新，请重新发牌';
        end if;
        if jsonb_typeof(p_data -> 'candidate_ids') is distinct from 'array'
          or jsonb_typeof(p_data -> 'seen_ids') is distinct from 'array' then
          raise exception '餐厅候选格式不正确';
        end if;
        target := case when room.filters ->> 'dealCount' in ('3', '4', '5')
          then (room.filters ->> 'dealCount')::int else 3 end;
        if p_action = 'screen' and (room.filters ->> 'mode' is distinct from 'full'
          or jsonb_array_length(p_data -> 'candidate_ids') not between 1 and 120)
        then
          raise exception '完整筛选的候选列表无效';
        elsif p_action = 'deal' and room.filters ->> 'mode' = 'full' then
          raise exception '请先开启完整筛选';
        elsif p_action = 'deal' and jsonb_array_length(p_data -> 'candidate_ids') <> target then
          raise exception '请先确认 % 家候选餐厅', target;
        end if;
        if
          exists (select from jsonb_array_elements(p_data -> 'candidate_ids') as c(id)
            where jsonb_typeof(id) <> 'string')
          or exists (select from jsonb_array_elements_text(p_data -> 'candidate_ids') as c(id)
            where id is null or id !~ '^[a-zA-Z0-9_-]{1,80}$')
          or (select count(distinct id) from jsonb_array_elements_text(p_data -> 'candidate_ids') as c(id))
            <> jsonb_array_length(p_data -> 'candidate_ids') then
          raise exception '候选餐厅必须各不相同';
        end if;
        if room.status = 'revealed' then
          room.round := room.round + 1;
        end if;
        room.status := case when p_action = 'screen' then 'screening' else 'voting' end;
        room.candidate_ids := p_data -> 'candidate_ids';
        room.seen_ids := p_data -> 'seen_ids';
        room.votes := '{}'::jsonb;
        room.result := null;
      when 'vote', 'reveal' then
        if room.status not in ('voting', 'screening', 'final_voting')
          or p_data -> 'round' is distinct from to_jsonb(room.round)
        then
          raise exception '本轮投票已结束，请查看最新房间状态';
        end if;
        if p_action = 'vote' then
          if jsonb_typeof(p_data -> 'votes') is distinct from 'object' then
            raise exception '请对所有候选餐厅表态';
          end if;
          if room.status = 'final_voting' then
            if jsonb_typeof(p_data -> 'votes' -> 'choice') is distinct from 'string'
              or not (room.candidate_ids ? (p_data -> 'votes' ->> 'choice')) then
              raise exception '请在入围餐厅里选一家';
            end if;
            room.votes := room.votes || jsonb_build_object(p_actor, jsonb_build_object('choice', p_data -> 'votes' ->> 'choice'));
          elsif exists (select from jsonb_array_elements_text(room.candidate_ids) as c(id)
                where coalesce((p_data -> 'votes') ->> id, '') not in ('like', 'pass'))
              or (select count(*) from jsonb_object_keys(p_data -> 'votes')) <> jsonb_array_length(room.candidate_ids) then
            raise exception '请对所有候选餐厅表态';
          else
            room.votes := room.votes || jsonb_build_object(p_actor, p_data -> 'votes');
          end if;
        elsif room.status = 'screening' then
          raise exception '请等所有成员完成初筛';
        elsif room.host_id <> p_actor or room.votes = '{}'::jsonb then
          raise exception '只有房主可在收到投票后提前开奖';
        end if;
        if p_action = 'reveal' or room.votes ?& array(select jsonb_object_keys(room.participants)) then
          room := public.eat_advance(room);
        end if;
      when 'leave' then
        -- 房主可以退出页面再回来。成员主动退出会从后续投票人数中移除。
        if room.host_id <> p_actor then
          room.participants := room.participants - p_actor;
          room.participant_keys := room.participant_keys - p_actor;
          if room.status <> 'revealed' then room.votes := room.votes - p_actor; end if;
          if room.status in ('voting', 'screening', 'final_voting')
            and room.votes ?& array(select jsonb_object_keys(room.participants)) then
            room := public.eat_advance(room);
          end if;
        end if;
      else
        raise exception '未知房间操作';
    end case;

    if p_action <> 'join' or room.participants <> (select participants from public.eat_rooms where room_code = p_code) then
      update public.eat_rooms set
        status = room.status, round = room.round, participants = room.participants,
        participant_keys = room.participant_keys, candidate_ids = room.candidate_ids,
        seen_ids = room.seen_ids, votes = room.votes, result = room.result,
        revision = room.revision + 1, updated_at = now()
      where room_code = p_code returning * into room;

      -- 广播只提示成员重新读取该房间。票与成员数据经授权后返回。
      perform realtime.send('{}'::jsonb, 'changed', 'eat_room_' || p_code, false);
    end if;
  end if;

  select coalesce(jsonb_object_agg(v.id, case when v.id = p_actor then v.ballot else '{}'::jsonb end), '{}'::jsonb)
    into response_votes from jsonb_each(room.votes) as v(id, ballot);
  return (to_jsonb(room) - 'participant_keys') || jsonb_build_object('votes', response_votes);
end
$$;

revoke execute on function public.eat_room(text, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.eat_room(text, text, text, text, jsonb) to anon, authenticated;
notify pgrst, 'reload schema';
commit;
