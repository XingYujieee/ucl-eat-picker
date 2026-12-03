-- 房间状态机回归测试：在一个装好 supabase_schema.sql / supabase_restaurants.sql 的本地 Postgres 里运行。
--   psql -v ON_ERROR_STOP=1 -f supabase_tests.sql
-- 需要 realtime.send(jsonb, text, text, boolean) 存在（本地可建一个空函数代替）。
-- 全部在事务里运行，结束时回滚，不留测试数据。
begin;

create function pg_temp.call(action text, code text, actor text, data jsonb default '{}'::jsonb)
returns jsonb language sql as $$
  select public.eat_room(action, code, actor, md5(actor), data)
$$;

create function pg_temp.profile(actor text) returns jsonb language sql as $$
  select jsonb_build_object('name', actor, 'avatar', '🍜', 'dietary', '[]'::jsonb)
$$;

create function pg_temp.expect_error(action text, code text, actor text, data jsonb, needle text)
returns void language plpgsql as $$
begin
  perform pg_temp.call(action, code, actor, data);
  raise exception 'expected error containing "%" but call succeeded', needle;
exception when raise_exception then
  if sqlerrm not like '%' || needle || '%' then
    raise exception 'expected error containing "%" but got "%"', needle, sqlerrm;
  end if;
end $$;

-- 建一个快速两轮房间：房主 + 两位成员，发 4 家候选。
create function pg_temp.quick_room(code text, members text[]) returns jsonb language plpgsql as $$
declare
  r jsonb;
  m text;
begin
  r := pg_temp.call('create', code, members[1], pg_temp.profile(members[1]) || jsonb_build_object('filters',
    '{"mode":"quick","selectionPolicy":"two_rounds","quickPick":true,"dealCount":3}'::jsonb));
  foreach m in array members[2:] loop
    r := pg_temp.call('join', code, m, pg_temp.profile(m));
  end loop;
  return pg_temp.call('deal', code, members[1], jsonb_build_object('revision', r -> 'revision',
    'candidate_ids', '["a","b","c","d"]'::jsonb, 'seen_ids', '[]'::jsonb));
end $$;

do $$
declare
  r jsonb;
  other_view jsonb;
begin
  -- 1. 有人挂机：房主可以按已交的选择直接开箱，进入第二轮。
  r := pg_temp.quick_room('aaaaaaaaaaaaaaa1', array['u_host', 'u_amy', 'u_bob']);
  assert r ->> 'status' = 'voting', 'deal should start voting';
  perform pg_temp.expect_error('force', 'aaaaaaaaaaaaaaa1', 'u_host', jsonb_build_object('round', 1), '至少要有一个人提交');
  r := pg_temp.call('vote', 'aaaaaaaaaaaaaaa1', 'u_amy', '{"round":1,"votes":{"a":"like","b":"like"}}');
  perform pg_temp.expect_error('force', 'aaaaaaaaaaaaaaa1', 'u_amy', jsonb_build_object('round', 1), '只有房主');
  r := pg_temp.call('force', 'aaaaaaaaaaaaaaa1', 'u_host', jsonb_build_object('round', 1));
  assert r ->> 'status' = 'second_screening', 'force should move to round two, got ' || (r ->> 'status');
  assert r -> 'candidate_ids' = '["a","b"]'::jsonb, 'shared box should hold a,b';

  -- 2. 第二轮也能强制开箱；只有一家被保留时直接揭晓。
  r := pg_temp.call('vote', 'aaaaaaaaaaaaaaa1', 'u_bob', '{"round":2,"votes":{"a":"pass","b":"like"}}');
  r := pg_temp.call('force', 'aaaaaaaaaaaaaaa1', 'u_host', jsonb_build_object('round', 2));
  assert r ->> 'status' = 'revealed' and r #>> '{result,mode}' = 'kept_single'
    and not ((r -> 'result') ? 'winnerId'), 'single kept restaurant must also wait for the shared draw';
  assert (select result ->> 'winnerId' = 'b' from public.eat_rooms where room_code = 'aaaaaaaaaaaaaaa1'),
    'single kept restaurant should win';

  -- 3. 移出没交的人后，其余人都交了就自动开箱。
  r := pg_temp.quick_room('aaaaaaaaaaaaaaa2', array['u_host', 'u_amy', 'u_bob']);
  r := pg_temp.call('vote', 'aaaaaaaaaaaaaaa2', 'u_host', '{"round":1,"votes":{"a":"like"}}');
  r := pg_temp.call('vote', 'aaaaaaaaaaaaaaa2', 'u_amy', '{"round":1,"votes":{"c":"like"}}');
  perform pg_temp.expect_error('kick', 'aaaaaaaaaaaaaaa2', 'u_amy', '{"target":"u_bob"}', '只有房主');
  perform pg_temp.expect_error('kick', 'aaaaaaaaaaaaaaa2', 'u_host', '{"target":"u_host"}', '不在房间');
  r := pg_temp.call('kick', 'aaaaaaaaaaaaaaa2', 'u_host', '{"target":"u_bob"}');
  assert not (r -> 'participants' ? 'u_bob'), 'kicked member should be gone';
  assert r ->> 'status' = 'second_screening' and r -> 'candidate_ids' = '["a","c"]'::jsonb,
    'kick should advance once everyone left has voted';
  begin
    perform pg_temp.call('read', 'aaaaaaaaaaaaaaa2', 'u_bob');
    raise exception 'kicked member should be rejected with PT404';
  exception when sqlstate 'PT404' then
    null;
  end;

  -- 4. 第二轮全员跳过：没有可抽的签。
  r := pg_temp.call('vote', 'aaaaaaaaaaaaaaa2', 'u_host', '{"round":2,"votes":{"a":"pass","c":"pass"}}');
  r := pg_temp.call('vote', 'aaaaaaaaaaaaaaa2', 'u_amy', '{"round":2,"votes":{"a":"pass","c":"pass"}}');
  assert r #>> '{result,mode}' = 'nothing_kept', 'all passes should keep nothing';

  -- 5. 签数按保留人数计：三人都保留 a 和 c，两家各有三张签。
  r := pg_temp.quick_room('aaaaaaaaaaaaaaa3', array['u_host', 'u_amy', 'u_bob']);
  r := pg_temp.call('vote', 'aaaaaaaaaaaaaaa3', 'u_host', '{"round":1,"votes":{"a":"like"}}');
  r := pg_temp.call('vote', 'aaaaaaaaaaaaaaa3', 'u_amy', '{"round":1,"votes":{"c":"like"}}');
  r := pg_temp.call('vote', 'aaaaaaaaaaaaaaa3', 'u_bob', '{"round":1,"votes":{"a":"like"}}');
  r := pg_temp.call('vote', 'aaaaaaaaaaaaaaa3', 'u_host', '{"round":2,"votes":{"a":"like","c":"like"}}');
  r := pg_temp.call('vote', 'aaaaaaaaaaaaaaa3', 'u_amy', '{"round":2,"votes":{"a":"like","c":"like"}}');
  r := pg_temp.call('vote', 'aaaaaaaaaaaaaaa3', 'u_bob', '{"round":2,"votes":{"a":"like","c":"like"}}');
  assert r #>> '{result,mode}' = 'kept_tickets', 'two kept restaurants should be drawn';
  assert r #> '{result,ticketIds}' = '["a","a","a","c","c","c"]'::jsonb, 'tickets: ' || (r #> '{result,ticketIds}')::text;
  assert (select result ->> 'winnerId' in ('a', 'c') from public.eat_rooms where room_code = 'aaaaaaaaaaaaaaa3'),
    'winner must come from the box';

  -- 6. 一个人的房间：第一轮选完直接抽签。
  r := pg_temp.quick_room('aaaaaaaaaaaaaaa4', array['u_solo']);
  r := pg_temp.call('vote', 'aaaaaaaaaaaaaaa4', 'u_solo', '{"round":1,"votes":{"b":"like","d":"like"}}');
  assert r ->> 'status' = 'revealed' and (r #>> '{result,solo}')::boolean, 'solo room should reveal directly';

  -- 7. 房主退出时按加入顺序交给下一位（不是 jsonb 键顺序）。
  r := pg_temp.call('create', 'aaaaaaaaaaaaaaa5', 'u_host', pg_temp.profile('u_host')
    || '{"filters":{"mode":"quick","selectionPolicy":"two_rounds"}}');
  r := pg_temp.call('join', 'aaaaaaaaaaaaaaa5', 'u_first_joined_member', pg_temp.profile('u_first_joined_member'));
  r := pg_temp.call('join', 'aaaaaaaaaaaaaaa5', 'u_zz', pg_temp.profile('u_zz'));
  r := pg_temp.call('leave', 'aaaaaaaaaaaaaaa5', 'u_host');
  assert r ->> 'host_id' = 'u_first_joined_member', 'host should pass to first joiner, got ' || (r ->> 'host_id');
  assert not (r ? 'member_order'), 'member_order should not be exposed';

  -- 8. 建房限流：同一请求方一分钟内第 7 次被拒绝。
  for i in 1..6 loop
    perform pg_temp.call('create', lpad(to_hex(i), 16, 'b'), 'u_spam', pg_temp.profile('u_spam')
      || jsonb_build_object('filters', '{}'::jsonb, 'room_requester', repeat('f', 64)));
  end loop;
  perform pg_temp.expect_error('create', lpad('7', 16, 'b'), 'u_spam', pg_temp.profile('u_spam')
    || jsonb_build_object('filters', '{}'::jsonb, 'room_requester', repeat('f', 64)), '建房太频繁');

  -- 9. 餐厅库：没有评分来源时 rating 为空，payload 里不留假分数。
  insert into public.eat_restaurants (id, name, name_zh, zone, cuisine, rating, payload)
    values ('t1', 'Test', '测试', 'ucl_walk', 'western', null, '{"rating":4.5,"ratingSource":"x"}');
  assert (select not (payload ? 'rating') and not (payload ? 'ratingSource') from public.eat_restaurants where id = 't1'),
    'null rating should strip payload rating';
  update public.eat_restaurants set rating = 4.2 where id = 't1';
  assert (select (payload ->> 'rating')::numeric = 4.2 from public.eat_restaurants where id = 't1'), 'rating should sync';

  -- 10. 没有代理请求头时同样封箱，只有到了公共时间才返回中签结果。
  perform set_config('request.headers', '{}', true);
  r := pg_temp.quick_room('aaaaaaaaaaaaaaa6', array['u_host', 'u_amy']);
  perform pg_temp.call('vote', 'aaaaaaaaaaaaaaa6', 'u_host', '{"round":1,"votes":{"a":"like"}}');
  perform pg_temp.call('vote', 'aaaaaaaaaaaaaaa6', 'u_amy', '{"round":1,"votes":{"b":"like"}}');
  perform pg_temp.call('vote', 'aaaaaaaaaaaaaaa6', 'u_host', '{"round":2,"votes":{"a":"like","b":"like"}}');
  r := pg_temp.call('vote', 'aaaaaaaaaaaaaaa6', 'u_amy', '{"round":2,"votes":{"a":"like","b":"like"}}');
  other_view := pg_temp.call('read', 'aaaaaaaaaaaaaaa6', 'u_host');
  assert (r #>> '{result,drawAt}')::timestamptz > clock_timestamp();
  assert r -> 'result' = other_view -> 'result', 'the last vote must get the same sealed box as other members';
  assert not ((r -> 'result') ?| array['winnerId', 'draw']), 'the winner and proof must stay sealed';
  perform pg_temp.expect_error('react', 'aaaaaaaaaaaaaaa6', 'u_amy', '{"round":2,"sticker":"OK"}', '尚未开奖');
  update public.eat_rooms set result = jsonb_set(result, '{drawAt}', to_jsonb(clock_timestamp() - interval '1 second'))
    where room_code = 'aaaaaaaaaaaaaaa6';
  r := pg_temp.call('read', 'aaaaaaaaaaaaaaa6', 'u_host');
  other_view := pg_temp.call('read', 'aaaaaaaaaaaaaaa6', 'u_amy');
  assert r -> 'result' = other_view -> 'result' and r #>> '{result,winnerId}' in ('a', 'b');
  assert jsonb_array_length(r #> '{result,ticketIds}') = 4, 'the shared clock must keep the original ticket weights';
  perform pg_temp.expect_error('react', 'aaaaaaaaaaaaaaa6', 'u_amy', '{"round":1,"sticker":"OK"}', '已经结束');
  perform pg_temp.expect_error('react', 'aaaaaaaaaaaaaaa6', 'u_amy', '{"round":2,"sticker":"other"}', '无效');
  perform pg_temp.call('react', 'aaaaaaaaaaaaaaa6', 'u_amy', '{"round":2,"sticker":"OK"}');
  perform pg_temp.call('react', 'aaaaaaaaaaaaaaa6', 'u_host', '{"round":2,"sticker":"WOW"}');
  r := pg_temp.call('react', 'aaaaaaaaaaaaaaa6', 'u_amy', '{"round":2,"sticker":"冲！"}');
  other_view := pg_temp.call('read', 'aaaaaaaaaaaaaaa6', 'u_host');
  assert other_view #> '{result,reactions}' = '{"u_host":"WOW","u_amy":"冲！"}'::jsonb;
  assert other_view #> '{result,reactions}' = r #> '{result,reactions}', 'both members should see the same stickers';
  r := pg_temp.call('deal', 'aaaaaaaaaaaaaaa6', 'u_host', jsonb_build_object('revision', r -> 'revision',
    'candidate_ids', '["a","b"]'::jsonb, 'seen_ids', '[]'::jsonb));
  assert r -> 'result' = 'null'::jsonb, 'a new round clears its previous stickers';

  -- 11. 代理鉴权开启后，无令牌请求被拒绝，Worker 仍可读房间。
  insert into public.eat_room_api_settings (proxy_token_sha256)
    values (encode(sha256(convert_to('test-room-proxy', 'UTF8')), 'hex'))
    on conflict (singleton) do update set proxy_token_sha256 = excluded.proxy_token_sha256, require_proxy = true;
  begin
    perform pg_temp.call('read', 'aaaaaaaaaaaaaaa6', 'u_host');
    raise exception 'missing proxy token should be refused';
  exception when sqlstate 'PT403' then
    null;
  end;
  perform set_config('request.headers', '{"x-ucl-room-token":"test-room-proxy"}', true);
  r := pg_temp.call('read', 'aaaaaaaaaaaaaaa6', 'u_host');
  assert r ->> 'room_code' = 'aaaaaaaaaaaaaaa6';

  -- 12. 跳过即否决（只在这一局内）：第一轮有人跳过的店进不了公共箱；第二轮有人跳过的店出局；新开一局不受影响。
  perform set_config('request.headers', '{"x-ucl-room-token":"test-room-proxy"}', true);
  r := pg_temp.quick_room('aaaaaaaaaaaaaaa7', array['u_host', 'u_amy']);
  perform pg_temp.expect_error('vote', 'aaaaaaaaaaaaaaa7', 'u_host', '{"round":1,"votes":{"a":"pass"}}', '请放入 1 到');
  perform pg_temp.call('vote', 'aaaaaaaaaaaaaaa7', 'u_host', '{"round":1,"votes":{"a":"like","b":"like","c":"like","d":"pass"}}');
  r := pg_temp.call('vote', 'aaaaaaaaaaaaaaa7', 'u_amy', '{"round":1,"votes":{"d":"like","a":"pass","b":"like"}}');
  assert r ->> 'status' = 'second_screening' and r -> 'candidate_ids' = '["b","c"]'::jsonb,
    'round-one vetoes must stay out of the box, got ' || (r -> 'candidate_ids')::text;
  perform pg_temp.call('vote', 'aaaaaaaaaaaaaaa7', 'u_host', '{"round":2,"votes":{"b":"like","c":"like"}}');
  r := pg_temp.call('vote', 'aaaaaaaaaaaaaaa7', 'u_amy', '{"round":2,"votes":{"b":"like","c":"pass"}}');
  assert r #>> '{result,mode}' = 'kept_single' and r #> '{result,survivorIds}' = '["b"]'::jsonb,
    'a single round-two veto must knock c out';
  assert (select result ->> 'winnerId' = 'b' and result -> 'ticketIds' = '["b","b"]'::jsonb
    from public.eat_rooms where room_code = 'aaaaaaaaaaaaaaa7'), 'vetoed c must hold no tickets';
  update public.eat_rooms set result = result - 'drawAt' where room_code = 'aaaaaaaaaaaaaaa7';
  r := pg_temp.call('deal', 'aaaaaaaaaaaaaaa7', 'u_host', jsonb_build_object('revision', r -> 'revision',
    'candidate_ids', '["a","b","c","d"]'::jsonb, 'seen_ids', '[]'::jsonb));
  assert r -> 'candidate_ids' = '["a","b","c","d"]'::jsonb, 'a new game must not inherit earlier vetoes';

  raise notice 'all room tests passed';
end $$;

rollback;
