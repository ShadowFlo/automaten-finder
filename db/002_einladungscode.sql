create table public.af_config (
  only_row boolean primary key default true check (only_row),
  code text not null
);
create table public.members (
  device_hash bytea primary key,
  joined_at timestamptz not null default now()
);
alter table public.af_config enable row level security;
alter table public.members enable row level security;
revoke all on public.af_config, public.members from anon, authenticated;

insert into public.af_config (code)
select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + get_byte(r.b, i) % 32, 1), '')
from (select uuid_send(gen_random_uuid()) as b) r, unnest(array[0, 1, 2, 3, 4, 5, 10, 11]) as i;

insert into public.members (device_hash) select distinct owner_hash from public.machines;

create function public.af_member(p_key text) returns bytea
language plpgsql stable set search_path = '' as $$
declare v_hash bytea := public.af_hash(p_key);
begin
  if not exists (select 1 from public.members where device_hash = v_hash) then raise exception 'no access'; end if;
  return v_hash;
end $$;

create function public.af_join(p_code text, p_key text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.af_config where code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'))) then return false; end if;
  insert into public.members (device_hash) values (public.af_hash(p_key)) on conflict do nothing;
  return true;
end $$;

alter function public.af_area(double precision, double precision, double precision, double precision, text) rename to af_area_data;
create function public.af_area(p_south double precision, p_west double precision, p_north double precision, p_east double precision, p_key text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.af_member(p_key);
  return public.af_area_data(p_south, p_west, p_north, p_east, p_key);
end $$;

alter function public.af_add(double precision, double precision, text, text, boolean, boolean, text) rename to af_add_data;
create function public.af_add(p_lat double precision, p_lng double precision, p_address text, p_note text, p_card boolean, p_cash boolean, p_key text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform public.af_member(p_key);
  return public.af_add_data(p_lat, p_lng, p_address, p_note, p_card, p_cash, p_key);
end $$;

alter function public.af_mark(text, double precision, double precision, boolean) rename to af_mark_data;
create function public.af_mark(p_id text, p_lat double precision, p_lng double precision, p_works boolean, p_key text)
returns timestamptz language plpgsql security definer set search_path = '' as $$
begin
  perform public.af_member(p_key);
  return public.af_mark_data(p_id, p_lat, p_lng, p_works);
end $$;

alter function public.af_gone(text, double precision, double precision, boolean, text) rename to af_gone_data;
create function public.af_gone(p_id text, p_lat double precision, p_lng double precision, p_gone boolean, p_key text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  perform public.af_member(p_key);
  return public.af_gone_data(p_id, p_lat, p_lng, p_gone, p_key);
end $$;

revoke execute on function public.af_member(text),
  public.af_area_data(double precision, double precision, double precision, double precision, text),
  public.af_add_data(double precision, double precision, text, text, boolean, boolean, text),
  public.af_mark_data(text, double precision, double precision, boolean),
  public.af_gone_data(text, double precision, double precision, boolean, text) from public, anon, authenticated;
revoke execute on function public.af_join(text, text),
  public.af_area(double precision, double precision, double precision, double precision, text),
  public.af_add(double precision, double precision, text, text, boolean, boolean, text),
  public.af_mark(text, double precision, double precision, boolean, text),
  public.af_gone(text, double precision, double precision, boolean, text) from public;
grant execute on function public.af_join(text, text),
  public.af_area(double precision, double precision, double precision, double precision, text),
  public.af_add(double precision, double precision, text, text, boolean, boolean, text),
  public.af_mark(text, double precision, double precision, boolean, text),
  public.af_gone(text, double precision, double precision, boolean, text) to anon, authenticated;

select code as einladungscode from public.af_config;
