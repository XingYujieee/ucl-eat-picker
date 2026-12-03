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
  add column if not exists revision integer not null default 0,
  add column if not exists ballot_receipts jsonb not null default '{}'::jsonb,
  add column if not exists member_order jsonb not null default '[]'::jsonb;

create index if not exists eat_rooms_updated_at_idx on public.eat_rooms (updated_at);

alter table public.eat_rooms enable row level security;
revoke all on public.eat_rooms from public, anon, authenticated;
drop policy if exists "Allow public read eat_rooms" on public.eat_rooms;
drop policy if exists "Allow public insert eat_rooms" on public.eat_rooms;
drop policy if exists "Allow public update eat_rooms" on public.eat_rooms;

create table if not exists public.eat_room_api_settings (
  singleton boolean primary key default true check (singleton),
  proxy_token_sha256 text not null,
  require_proxy boolean not null default true
);

alter table public.eat_room_api_settings alter column require_proxy set default true;
alter table public.eat_room_api_settings enable row level security;
revoke all on public.eat_room_api_settings from public, anon, authenticated;

-- 建房限流：Worker 用 IP 的 HMAC 摘要标识请求方，每分钟最多建 6 个房间。
create table if not exists public.eat_room_attempts (
  requester text not null,
  minute timestamptz not null,
  attempts integer not null default 1,
  primary key (requester, minute)
);
alter table public.eat_room_attempts enable row level security;
revoke all on public.eat_room_attempts from public, anon, authenticated;

-- 清理 30 天没动过的房间和一天前的限流计数。房间 7 天后就读不到了，这里只是回收空间。
create or replace function public.eat_cleanup()
returns void
language sql
volatile
set search_path = ''
as $$
  delete from public.eat_rooms where updated_at < now() - interval '30 days';
  delete from public.eat_room_attempts where minute < now() - interval '1 day';
$$;

revoke execute on function public.eat_cleanup() from public, anon, authenticated;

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
      count(*) filter (where v.ballot ->> c.id = 'meh') as mehs,
      count(*) filter (where v.ballot ->> c.id = 'pass') as passes
    from jsonb_array_elements_text(candidates) with ordinality as c(id, position)
    cross join jsonb_each(ballots) as v(id, ballot)
    group by c.id, c.position
  ), results as (
    select jsonb_agg(jsonb_build_object('id', id, 'likeCount', likes,
      'mehCount', mehs, 'passCount', passes) order by position) as stats,
      array_agg(id order by position) filter (where passes = 0 and likes + mehs > 0) as survivors,
      (array_agg(id order by passes, likes desc, mehs desc, position))[1] as compromise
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

create or replace function public.eat_second_result(candidates jsonb, ballots jsonb)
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
  ), tickets as (
    -- 每人每保留一家，就往箱里放一张签：保留 k 次的餐厅有 k 张签。
    -- 跳过即否决：只要有人跳过，这家直接出局，不进签池。
    select array_agg(c.id order by c.position, n) as ids
    from counts as c cross join generate_series(1, c.likes::int) as n
    where c.passes = 0
  ), ready as (
    select jsonb_agg(jsonb_build_object('id', id, 'likeCount', likes,
      'mehCount', 0, 'passCount', passes) order by position) as stats,
      array_agg(id order by position) filter (where likes > 0 and passes = 0) as kept,
      (select ids from tickets) as ticket_ids
    from counts
  ), drawn as materialized (
    select *, public.eat_draw(ticket_ids) as draw from ready
  )
  select jsonb_build_object(
    'mode', case when kept is null then 'nothing_kept'
      when cardinality(kept) = 1 then 'kept_single' else 'kept_tickets' end,
    'winnerId', coalesce(draw ->> 'winnerId', kept[1]),
    'survivorIds', coalesce(to_jsonb(kept), '[]'::jsonb),
    'ticketIds', coalesce(to_jsonb(ticket_ids), '[]'::jsonb),
    'stats', coalesce(stats, '[]'::jsonb),
    'voterCount', (select count(*) from jsonb_object_keys(ballots))
  ) || case when draw is null or cardinality(kept) = 1 then '{}'::jsonb else jsonb_build_object('draw', draw) end
  from drawn
$$;

revoke execute on function public.eat_second_result(jsonb, jsonb) from public, anon, authenticated;

create or replace function public.eat_submission_summary(ballots jsonb, receipts jsonb, likes_only boolean)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(v.id, jsonb_build_object(
      'serial', coalesce(receipts -> v.id, '0'::jsonb),
      'count', (select count(*) from jsonb_each_text(v.ballot) as choices(id, value)
        where value = 'like' or (not likes_only and value = 'meh'))
    )), '{}'::jsonb)
    from jsonb_each(ballots) as v(id, ballot)
$$;

revoke execute on function public.eat_submission_summary(jsonb, jsonb, boolean) from public, anon, authenticated;

create or replace function public.eat_advance(current_room public.eat_rooms)
returns public.eat_rooms
language plpgsql
volatile
set search_path = ''
as $$
declare
  shortlist jsonb;
begin
  if current_room.status = 'second_screening' then
    current_room.result := public.eat_second_result(current_room.candidate_ids, current_room.votes);
  elsif current_room.filters ->> 'selectionPolicy' = 'two_rounds' then
    select jsonb_agg(c.id order by c.position) into shortlist
      from jsonb_array_elements_text(current_room.candidate_ids) with ordinality as c(id, position)
      where exists (select from jsonb_each(current_room.votes) as v(id, ballot)
        where v.ballot ->> c.id = 'like')
      -- 跳过即否决：第一轮有人跳过的店进不了公共箱（只在这一局内有效，新开一局不受影响）。
      and not exists (select from jsonb_each(current_room.votes) as v(id, ballot)
        where v.ballot ->> c.id = 'pass');
    if shortlist is not null and (select count(*) from jsonb_object_keys(current_room.participants)) = 1 then
      -- 房间里只有一个人：第一轮选完就直接按选中的店抽签，不再自己筛第二遍。
      current_room.candidate_ids := shortlist;
      current_room.result := public.eat_second_result(shortlist, current_room.votes)
        || jsonb_build_object('solo', true);
      current_room.status := 'revealed';
      return current_room;
    end if;
    if shortlist is not null then
      current_room.status := 'second_screening';
      current_room.round := current_room.round + 1;
      current_room.result := jsonb_build_object('mode', 'shared_box', 'firstSubmissions',
        public.eat_submission_summary(current_room.votes, current_room.ballot_receipts, true));
      current_room.candidate_ids := shortlist;
      current_room.votes := '{}'::jsonb;
      current_room.ballot_receipts := '{}'::jsonb;
      return current_room;
    end if;
    current_room.result := jsonb_build_object('mode', 'empty_shared_box',
      'winnerId', null, 'survivorIds', '[]'::jsonb, 'stats', '[]'::jsonb);
  else
    current_room.result := public.eat_result(current_room.candidate_ids, current_room.votes);
  end if;
  current_room.status := 'revealed';
  if current_room.result ->> 'winnerId' is not null
    and (select count(*) from jsonb_object_keys(current_room.participants)) > 1 then
    current_room.result := current_room.result || jsonb_build_object('drawAt', clock_timestamp() + interval '2.5 seconds');
  end if;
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
  response_submissions jsonb;
  response_result jsonb;
  response_time timestamptz;
  previous_ballot jsonb;
  required_token_hash text;
  request_token text;
  target int;
  quick_pick boolean;
  kicked text;
  attempt_count int;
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
        where (feature in ('cuisine_noodles', 'cuisine_chinese_stirfry', 'cuisine_japanese', 'cuisine_korean',
          'cuisine_southeast_asian', 'cuisine_western', 'cuisine_south_asian', 'cuisine_mediterranean',
          'cuisine_latin', 'cuisine_african', 'noodles', 'fast_serve', 'hot_soup', 'rice_curry',
          'spicy', 'healthy') or feature ~ '^dish_[a-z_]{2,40}$')
          and jsonb_typeof(score) = 'number' and score between '-16'::jsonb and '16'::jsonb
      ), '{}'::jsonb)
    );
  end if;

  if p_action = 'create' then
    if jsonb_typeof(p_data -> 'filters') is distinct from 'object' then
      raise exception '房间筛选条件格式不正确';
    end if;
    if p_data ->> 'room_requester' ~ '^[a-f0-9]{64}$' then
      insert into public.eat_room_attempts as counters (requester, minute)
        values (p_data ->> 'room_requester', date_trunc('minute', statement_timestamp()))
        on conflict (requester, minute) do update set attempts = counters.attempts + 1
        returning attempts into attempt_count;
      if attempt_count > 6 then
        raise exception '建房太频繁，请一分钟后再试';
      end if;
    end if;
    if random() < 0.05 then
      perform public.eat_cleanup();
    end if;
    insert into public.eat_rooms (room_code, host_id, filters, participants, participant_keys, member_order)
    values (p_code, p_actor, p_data -> 'filters', jsonb_build_object(p_actor, member),
      jsonb_build_object(p_actor, actor_key), jsonb_build_array(p_actor))
    returning * into room;
  elsif p_action = 'read' then
    select * into room from public.eat_rooms
      where room_code = p_code and participant_keys ->> p_actor = actor_key
      and updated_at >= now() - interval '7 days';
    if not found then
      raise exception using errcode = 'PT404', message = '房间不存在、已过期或尚未加入';
    end if;
  else
    select * into room from public.eat_rooms where room_code = p_code
      and updated_at >= now() - interval '7 days' for update;
    if not found then
      raise exception '房间不存在或已过期';
    end if;
    if p_action = 'join' and not (room.participant_keys ? p_actor) then
      if room.status = 'second_screening' then
        raise exception '第二轮已开始。等这轮结束再加入下一局。';
      end if;
      room.participant_keys := room.participant_keys || jsonb_build_object(p_actor, actor_key);
      room.member_order := (room.member_order - p_actor) || jsonb_build_array(p_actor);
    elsif room.participant_keys ->> p_actor is distinct from actor_key then
      raise exception '当前浏览器没有该成员的房间权限';
    end if;

    quick_pick := coalesce(room.filters ->> 'selectionPolicy' = 'two_rounds'
      and room.filters ->> 'mode' = 'quick' and room.filters -> 'quickPick' = 'true'::jsonb, false);

    case p_action
      when 'join', 'profile' then
        room.participants := room.participants || jsonb_build_object(p_actor, member);
      when 'deal', 'screen' then
        if room.host_id <> p_actor or room.status not in ('lobby', 'revealed') then
          raise exception '只有房主可以开始新一轮盲投';
        end if;
        if clock_timestamp() < (room.result ->> 'drawAt')::timestamptz then
          raise exception '公共签箱正在开奖';
        end if;
        if p_data -> 'revision' is distinct from to_jsonb(room.revision) then
          raise exception '房间成员或筛选已更新，请重新发牌';
        end if;
        if jsonb_typeof(p_data -> 'candidate_ids') is distinct from 'array'
          or jsonb_typeof(p_data -> 'seen_ids') is distinct from 'array' then
          raise exception '餐厅候选格式不正确';
        end if;
        target := case
          when (room.filters ->> 'dealCount') ~ '^[0-9]{1,2}$'
            and (room.filters ->> 'dealCount')::int between 2 and 20
          then (room.filters ->> 'dealCount')::int
          else 3
        end;
        if p_action = 'screen' and (room.filters ->> 'mode' is distinct from 'full'
          or jsonb_array_length(p_data -> 'candidate_ids') not between 1 and 250)
        then
          raise exception '完整筛选的候选列表无效';
        elsif p_action = 'deal' and room.filters ->> 'mode' = 'full' then
          raise exception '请先开启完整筛选';
        elsif p_action = 'deal' and quick_pick
          and jsonb_array_length(p_data -> 'candidate_ids') not between 1 and 250 then
          raise exception '第一轮的候选列表无效';
        elsif p_action = 'deal' and not quick_pick
          and jsonb_array_length(p_data -> 'candidate_ids') <> target then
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
        room.ballot_receipts := '{}'::jsonb;
        room.result := null;
      when 'vote' then
        if room.status not in ('voting', 'screening', 'second_screening')
          or p_data -> 'round' is distinct from to_jsonb(room.round)
        then
          raise exception '本轮投票已结束，请查看最新房间状态';
        end if;
          previous_ballot := room.votes -> p_actor;
          if jsonb_typeof(p_data -> 'votes') is distinct from 'object' then
            raise exception '请对所有候选餐厅表态';
          end if;
          target := case
            when (room.filters ->> 'dealCount') ~ '^[0-9]{1,2}$'
              and (room.filters ->> 'dealCount')::int between 2 and 20
            then (room.filters ->> 'dealCount')::int
            else 3
          end;
          if room.status = 'voting' and quick_pick then
            -- 快速盲投第一轮：每人放入 1 到 N 家（like），刷到不想要的可以跳过（pass = 否决）。
            if exists (select from jsonb_each(p_data -> 'votes') as v(id, choice)
                  where choice not in ('"like"'::jsonb, '"pass"'::jsonb) or not (room.candidate_ids ? v.id))
                or (select count(*) from jsonb_each(p_data -> 'votes') as v(id, choice) where choice = '"like"'::jsonb)
                  not between 1 and least(target, jsonb_array_length(room.candidate_ids)) then
              raise exception '请放入 1 到 % 家餐厅', least(target, jsonb_array_length(room.candidate_ids));
            end if;
            room.votes := room.votes || jsonb_build_object(p_actor, p_data -> 'votes');
          elsif exists (select from jsonb_array_elements_text(room.candidate_ids) as c(id)
                where coalesce((p_data -> 'votes') ->> id, '') not in ('like', 'pass', 'meh')
                  or (room.status = 'second_screening' and (p_data -> 'votes') ->> id = 'meh'))
              or (select count(*) from jsonb_object_keys(p_data -> 'votes')) <> jsonb_array_length(room.candidate_ids) then
            raise exception '请对所有候选餐厅表态';
          else
            room.votes := room.votes || jsonb_build_object(p_actor, p_data -> 'votes');
          end if;
          if previous_ballot is distinct from (room.votes -> p_actor) or not (room.ballot_receipts ? p_actor) then
            room.ballot_receipts := room.ballot_receipts || jsonb_build_object(p_actor, room.revision + 1);
          end if;
        if room.votes ?& array(select jsonb_object_keys(room.participants)) then
          room := public.eat_advance(room);
        end if;
      when 'react' then
        if room.status <> 'revealed' or room.result ->> 'winnerId' is null
          or p_data -> 'round' is distinct from to_jsonb(room.round)
          or clock_timestamp() < (room.result ->> 'drawAt')::timestamptz then
          raise exception '这轮尚未开奖或已经结束';
        end if;
        if coalesce(p_data ->> 'sticker', '') not in ('OK', 'WOW', '冲！', '再议…') then
          raise exception '无效的回应贴纸';
        end if;
        room.result := jsonb_set(room.result, '{reactions}',
          coalesce(room.result -> 'reactions', '{}'::jsonb) || jsonb_build_object(p_actor, p_data ->> 'sticker'));
      when 'leave' then
        -- 房主独自在房间时主动退出不改动房间（回来还是房主）。
        -- 有其他成员时，房主退出会把房主转给剩下的一位成员。成员主动退出会从后续投票人数中移除。
        if room.host_id <> p_actor or room.participants - p_actor <> '{}'::jsonb then
          room.participants := room.participants - p_actor;
          room.participant_keys := room.participant_keys - p_actor;
          room.member_order := room.member_order - p_actor;
          if room.host_id = p_actor then
            -- 按加入顺序交给下一位成员；旧房间没有加入顺序时退回任意一位。
            room.host_id := coalesce(
              (select m.uid from jsonb_array_elements_text(room.member_order) with ordinality as m(uid, position)
                where room.participants ? m.uid order by m.position limit 1),
              (select key from jsonb_object_keys(room.participants) as k(key) limit 1));
          end if;
          if room.status <> 'revealed' then
            room.votes := room.votes - p_actor;
            room.ballot_receipts := room.ballot_receipts - p_actor;
          end if;
          if room.status in ('voting', 'screening', 'second_screening')
            and room.votes ?& array(select jsonb_object_keys(room.participants)) then
            room := public.eat_advance(room);
          end if;
        end if;
      when 'force' then
        -- 房主不等还没提交的人：按已收到的选择直接结算本轮，没交的人这轮视为跳过。
        if room.host_id <> p_actor then
          raise exception '只有房主可以直接开箱';
        end if;
        if room.status not in ('voting', 'screening', 'second_screening')
          or p_data -> 'round' is distinct from to_jsonb(room.round) then
          raise exception '本轮投票已结束，请查看最新房间状态';
        end if;
        if room.votes = '{}'::jsonb then
          raise exception '至少要有一个人提交后才能开箱';
        end if;
        room := public.eat_advance(room);
      when 'kick' then
        kicked := p_data ->> 'target';
        if room.host_id <> p_actor then
          raise exception '只有房主可以移出成员';
        end if;
        if kicked is null or kicked = p_actor or not (room.participants ? kicked) then
          raise exception '要移出的成员不在房间里';
        end if;
        room.participants := room.participants - kicked;
        room.participant_keys := room.participant_keys - kicked;
        room.member_order := room.member_order - kicked;
        if room.status <> 'revealed' then
          room.votes := room.votes - kicked;
          room.ballot_receipts := room.ballot_receipts - kicked;
        end if;
        if room.status in ('voting', 'screening', 'second_screening')
          and room.votes ?& array(select jsonb_object_keys(room.participants)) then
          room := public.eat_advance(room);
        end if;
      else
        raise exception '未知房间操作';
    end case;

    if p_action <> 'join' or room.participants <> (select participants from public.eat_rooms where room_code = p_code) then
      update public.eat_rooms set
        status = room.status, host_id = room.host_id, round = room.round, participants = room.participants,
        participant_keys = room.participant_keys, member_order = room.member_order, candidate_ids = room.candidate_ids,
        seen_ids = room.seen_ids, votes = room.votes, ballot_receipts = room.ballot_receipts, result = room.result,
        revision = room.revision + 1, updated_at = now()
      where room_code = p_code returning * into room;

      -- 广播只提示成员重新读取该房间。票与成员数据经授权后返回。
      perform realtime.send('{}'::jsonb, 'changed', 'eat_room_' || p_code, false);
    end if;
  end if;

  select coalesce(jsonb_object_agg(v.id, case when v.id = p_actor then v.ballot else '{}'::jsonb end), '{}'::jsonb)
    into response_votes from jsonb_each(room.votes) as v(id, ballot);
  response_submissions := public.eat_submission_summary(room.votes, room.ballot_receipts,
    coalesce(room.filters ->> 'selectionPolicy' = 'two_rounds', false));
  response_time := clock_timestamp();
  response_result := room.result;
  if response_time < (response_result ->> 'drawAt')::timestamptz then
    -- 留下签池和公共时间。签号、随机证明和中签店一起解锁。
    response_result := response_result - 'winnerId' - 'draw';
  end if;
  return (to_jsonb(room) - 'participant_keys' - 'ballot_receipts' - 'member_order')
    || jsonb_build_object('votes', response_votes, 'submissions', response_submissions,
      'result', response_result, 'serverTime', response_time);
end
$$;

revoke execute on function public.eat_room(text, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.eat_room(text, text, text, text, jsonb) to anon, authenticated;
notify pgrst, 'reload schema';
commit;
