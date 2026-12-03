-- UCL 觅食餐厅库云端表（支持 Supabase Studio 可视化增删改 + Agent 脚本定期巡检同步）
begin;

create table if not exists public.eat_restaurants (
  id text primary key check (id ~ '^[a-zA-Z0-9_-]{1,80}$'),
  name text not null,
  name_zh text not null,
  zone text not null check (zone in ('ucl_walk', 'chinatown_soho', 'kings_cross')),
  cuisine text not null,
  rating numeric(2, 1),
  unavailable boolean not null default false,
  status_note text,
  last_verified_at date,
  payload jsonb not null,
  updated_at timestamptz not null default now()
);

-- 评分只来自有来源的数据（Google Maps 快照），没有评分时为 null，不再默认 4.5。
alter table public.eat_restaurants alter column rating drop not null;
alter table public.eat_restaurants alter column rating drop default;

-- 当人工在 Supabase Table Editor 直接修改表头常用列时，自动同步回 payload JSON，无需手改大段 JSON
create or replace function public.eat_sync_restaurant_payload()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  new.payload := coalesce(new.payload, '{}'::jsonb) || jsonb_build_object(
    'id', new.id,
    'name', new.name,
    'nameZh', new.name_zh,
    'zone', new.zone,
    'cuisine', new.cuisine
  );
  if new.rating is null then
    new.payload := new.payload - 'rating' - 'ratingSource' - 'ratingCheckedAt' - 'googleReviewCount' - 'googleRating';
  else
    new.payload := new.payload || jsonb_build_object('rating', new.rating::float8);
  end if;
  if new.unavailable then
    new.payload := new.payload || jsonb_build_object('unavailable', true);
    if new.status_note is not null and length(new.status_note) > 0 then
      new.payload := new.payload || jsonb_build_object('statusNote', new.status_note);
    end if;
  else
    new.payload := new.payload - 'unavailable' - 'statusNote';
  end if;
  return new;
end
$$;

drop trigger if exists trg_eat_restaurants_sync on public.eat_restaurants;
create trigger trg_eat_restaurants_sync
  before insert or update on public.eat_restaurants
  for each row execute function public.eat_sync_restaurant_payload();

alter table public.eat_restaurants enable row level security;

-- 允许前端/Worker 只读拉取，仅限服务端 Service Role 或 Supabase 控制台人工/Agent 写入
drop policy if exists "Allow public read eat_restaurants" on public.eat_restaurants;
create policy "Allow public read eat_restaurants"
  on public.eat_restaurants for select
  to anon, authenticated
  using (true);

revoke insert, update, delete on public.eat_restaurants from public, anon, authenticated;

-- 旧数据里没有来源的 4.5 默认分清空（触发器会同步删掉 payload 里的 rating）。
update public.eat_restaurants set rating = null where not (payload ? 'ratingSource');

notify pgrst, 'reload schema';
commit;
