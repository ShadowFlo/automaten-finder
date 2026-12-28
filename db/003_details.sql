create table if not exists public.reports (
  machine_id text not null check (machine_id ~ '^((node|way|relation)/[0-9]{1,18}|db/[0-9a-f-]{36})$'),
  reporter_hash bytea not null,
  lat double precision not null check (lat between 45 and 56),
  lng double precision not null check (lng between 5 and 18),
  status text not null check (status in ('ok', 'broken', 'card', 'empty', 'note')),
  updated_at timestamptz not null default now(),
  primary key (machine_id, reporter_hash)
);
create index if not exists reports_place on public.reports (lat, lng);
create table if not exists public.machine_info (
  machine_id text primary key check (machine_id ~ '^((node|way|relation)/[0-9]{1,18}|db/[0-9a-f-]{36})$'),
  lat double precision not null check (lat between 45 and 56),
  lng double precision not null check (lng between 5 and 18),
  brands text[] not null default '{}' check (cardinality(brands) <= 20 and length(array_to_string(brands, ',')) <= 400),
  price int check (price between 100 and 9900),
  updated_at timestamptz not null default now()
);
create index if not exists info_place on public.machine_info (lat, lng);
create table if not exists public.photos (
  machine_id text primary key check (machine_id ~ '^((node|way|relation)/[0-9]{1,18}|db/[0-9a-f-]{36})$'),
  lat double precision not null check (lat between 45 and 56),
  lng double precision not null check (lng between 5 and 18),
  image bytea not null check (octet_length(image) <= 160000 and substring(image from 1 for 3) = '\xffd8ff'::bytea),
  owner_hash bytea not null,
  created_at timestamptz not null default now()
);
create index if not exists photos_place on public.photos (lat, lng);
alter table public.reports enable row level security;
alter table public.machine_info enable row level security;
alter table public.photos enable row level security;
revoke all on public.reports, public.machine_info, public.photos from anon, authenticated;

insert into public.reports (machine_id, reporter_hash, lat, lng, status, updated_at)
select machine_id, '\x00'::bytea, lat, lng, case when works then 'ok' else 'broken' end, updated_at from public.marks
on conflict do nothing;

create or replace function public.af_area_data(p_south double precision, p_west double precision, p_north double precision, p_east double precision, p_key text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'machines', coalesce((select jsonb_agg(jsonb_build_object('id', 'db/' || m.id, 'lat', m.lat, 'lng', m.lng, 'address', m.address,
        'note', m.note, 'card', m.card, 'cash', m.cash, 'at', m.created_at, 'own', m.owner_hash = public.af_hash(p_key)))
      from (select * from public.machines where lat between p_south and p_north and lng between p_west and p_east order by created_at desc limit 2000) m), '[]'::jsonb),
    'marks', coalesce((select jsonb_agg(jsonb_build_object('id', l.machine_id, 'ok', l.status = 'ok', 'status', l.status, 'at', l.updated_at, 'n', c.n, 'mine', c.mine))
      from (select * from (select distinct on (machine_id) * from public.reports
              where lat between p_south and p_north and lng between p_west and p_east order by machine_id, updated_at desc) d
            order by d.updated_at desc limit 2000) l
      cross join lateral (
        select greatest(count(*) filter (where s.reporter_hash <> '\x00'::bytea), 1) as n,
               max(s.updated_at) filter (where s.reporter_hash = public.af_hash(p_key)) as mine
        from public.reports s where s.machine_id = l.machine_id and s.status = l.status
          and s.updated_at > coalesce((select max(o.updated_at) from public.reports o where o.machine_id = l.machine_id and o.status <> l.status), '-infinity')) c), '[]'::jsonb),
    'infos', coalesce((select jsonb_agg(jsonb_build_object('id', i.machine_id, 'brands', i.brands, 'price', i.price, 'at', i.updated_at))
      from (select * from public.machine_info where lat between p_south and p_north and lng between p_west and p_east order by updated_at desc limit 2000) i), '[]'::jsonb),
    'photos', coalesce((select jsonb_agg(jsonb_build_object('id', f.machine_id, 'at', f.created_at))
      from (select machine_id, created_at from public.photos where lat between p_south and p_north and lng between p_west and p_east order by created_at desc limit 2000) f), '[]'::jsonb),
    'gone', coalesce((select jsonb_agg(g.machine_id)
      from (select machine_id from public.gone_reports where lat between p_south and p_north and lng between p_west and p_east
            group by machine_id having count(*) >= 2 limit 2000) g), '[]'::jsonb))
$$;

create or replace function public.af_report(p_id text, p_lat double precision, p_lng double precision, p_status text, p_key text)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare v_hash bytea := public.af_member(p_key); v_at timestamptz;
begin
  insert into public.reports (machine_id, reporter_hash, lat, lng, status) values (p_id, v_hash, p_lat, p_lng, p_status)
  on conflict (machine_id, reporter_hash) do update set status = excluded.status, updated_at = now() returning updated_at into v_at;
  if p_status = 'ok' then delete from public.gone_reports where machine_id = p_id; end if;
  return v_at;
end $$;

create or replace function public.af_mark(p_id text, p_lat double precision, p_lng double precision, p_works boolean, p_key text)
returns timestamptz language sql security definer set search_path = '' as $$
  select public.af_report(p_id, p_lat, p_lng, case when p_works then 'ok' else 'broken' end, p_key)
$$;

create or replace function public.af_info(p_id text, p_lat double precision, p_lng double precision, p_brands text[], p_price int, p_key text)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare v_at timestamptz;
begin
  perform public.af_member(p_key);
  insert into public.machine_info (machine_id, lat, lng, brands, price) values (p_id, p_lat, p_lng, coalesce(p_brands, '{}'), p_price)
  on conflict (machine_id) do update set brands = excluded.brands, price = excluded.price, updated_at = now() returning updated_at into v_at;
  return v_at;
end $$;

create or replace function public.af_photo(p_id text, p_key text) returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.af_member(p_key);
  return (select replace(encode(image, 'base64'), chr(10), '') from public.photos where machine_id = p_id);
end $$;

create or replace function public.af_photo_add(p_id text, p_lat double precision, p_lng double precision, p_image text, p_key text)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare v_hash bytea := public.af_member(p_key); v_at timestamptz;
begin
  if (select count(*) from public.photos where owner_hash = v_hash and created_at > now() - interval '1 day') >= 40
     or (select count(*) from public.photos) >= 2000 then raise exception 'too many photos'; end if;
  insert into public.photos (machine_id, lat, lng, image, owner_hash) values (p_id, p_lat, p_lng, decode(p_image, 'base64'), v_hash)
  on conflict (machine_id) do nothing returning created_at into v_at;
  return v_at;
end $$;

create or replace function public.af_photo_delete(p_id text, p_key text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform public.af_member(p_key);
  delete from public.photos where machine_id = p_id;
  return found;
end $$;

create or replace function public.af_delete(p_id text, p_key text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.machines where 'db/' || id = p_id and owner_hash = public.af_member(p_key);
  if not found then return false; end if;
  delete from public.marks where machine_id = p_id;
  delete from public.reports where machine_id = p_id;
  delete from public.machine_info where machine_id = p_id;
  delete from public.photos where machine_id = p_id;
  delete from public.gone_reports where machine_id = p_id;
  return true;
end $$;

revoke execute on function public.af_report(text, double precision, double precision, text, text),
  public.af_info(text, double precision, double precision, text[], int, text), public.af_photo(text, text),
  public.af_photo_add(text, double precision, double precision, text, text), public.af_photo_delete(text, text) from public;
grant execute on function public.af_report(text, double precision, double precision, text, text),
  public.af_info(text, double precision, double precision, text[], int, text), public.af_photo(text, text),
  public.af_photo_add(text, double precision, double precision, text, text), public.af_photo_delete(text, text) to anon, authenticated;

select 'Fertig' as ergebnis;
