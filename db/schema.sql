-- Gemeinsame Datenbank für den Automaten Finder (Supabase, einmal im SQL-Editor ausführen).
-- Die Tabellen sind von außen gesperrt. Die App darf nur die Funktionen unten aufrufen.

create table public.machines (
  id uuid primary key default gen_random_uuid(),
  lat double precision not null check (lat between 45 and 56),
  lng double precision not null check (lng between 5 and 18),
  address text not null default '' check (length(address) <= 120),
  note text not null default '' check (length(note) <= 200),
  card boolean not null,
  cash boolean not null,
  created_at timestamptz not null default now(),
  owner_hash bytea not null,
  check (card or cash)
);
create index machines_place on public.machines (lat, lng);
create index machines_created on public.machines (created_at);

create table public.marks (
  machine_id text primary key check (machine_id ~ '^((node|way|relation)/[0-9]{1,18}|db/[0-9a-f-]{36})$'),
  lat double precision not null check (lat between 45 and 56),
  lng double precision not null check (lng between 5 and 18),
  works boolean not null,
  updated_at timestamptz not null default now()
);
create index marks_place on public.marks (lat, lng);

create table public.gone_reports (
  machine_id text not null check (machine_id ~ '^((node|way|relation)/[0-9]{1,18}|db/[0-9a-f-]{36})$'),
  reporter_hash bytea not null,
  lat double precision not null check (lat between 45 and 56),
  lng double precision not null check (lng between 5 and 18),
  created_at timestamptz not null default now(),
  primary key (machine_id, reporter_hash)
);
create index gone_place on public.gone_reports (lat, lng);

alter table public.machines enable row level security;
alter table public.marks enable row level security;
alter table public.gone_reports enable row level security;
revoke all on public.machines, public.marks, public.gone_reports from anon, authenticated;

-- Jedes Gerät hat einen zufälligen Schlüssel. Gespeichert wird nur dessen Prüfsumme.
create function public.af_hash(p_key text) returns bytea
language plpgsql immutable set search_path = '' as $$
begin
  if p_key is null or length(p_key) not between 32 and 100 then raise exception 'bad key'; end if;
  return sha256(convert_to(p_key, 'UTF8'));
end $$;

create function public.af_area(p_south double precision, p_west double precision, p_north double precision, p_east double precision, p_key text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'machines', coalesce((select jsonb_agg(jsonb_build_object('id', 'db/' || m.id, 'lat', m.lat, 'lng', m.lng, 'address', m.address,
        'note', m.note, 'card', m.card, 'cash', m.cash, 'at', m.created_at, 'own', m.owner_hash = public.af_hash(p_key)))
      from (select * from public.machines where lat between p_south and p_north and lng between p_west and p_east order by created_at desc limit 2000) m), '[]'::jsonb),
    'marks', coalesce((select jsonb_agg(jsonb_build_object('id', k.machine_id, 'ok', k.works, 'at', k.updated_at))
      from (select * from public.marks where lat between p_south and p_north and lng between p_west and p_east order by updated_at desc limit 2000) k), '[]'::jsonb),
    -- Erst wenn zwei Geräte "Gibt es nicht mehr" melden, verschwindet ein Automat für alle.
    'gone', coalesce((select jsonb_agg(g.machine_id)
      from (select machine_id from public.gone_reports where lat between p_south and p_north and lng between p_west and p_east
            group by machine_id having count(*) >= 2 limit 2000) g), '[]'::jsonb))
$$;

create function public.af_add(p_lat double precision, p_lng double precision, p_address text, p_note text, p_card boolean, p_cash boolean, p_key text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_hash bytea := public.af_hash(p_key); v_row public.machines;
begin
  if (select count(*) from public.machines where owner_hash = v_hash and created_at > now() - interval '1 day') >= 50
     or (select count(*) from public.machines where created_at > now() - interval '1 hour') >= 500 then
    raise exception 'too many entries';
  end if;
  insert into public.machines (lat, lng, address, note, card, cash, owner_hash)
  values (p_lat, p_lng, trim(coalesce(p_address, '')), trim(coalesce(p_note, '')), p_card, p_cash, v_hash) returning * into v_row;
  return jsonb_build_object('id', 'db/' || v_row.id, 'at', v_row.created_at);
end $$;

create function public.af_delete(p_id text, p_key text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.machines where 'db/' || id = p_id and owner_hash = public.af_hash(p_key);
  if not found then return false; end if;
  delete from public.marks where machine_id = p_id;
  delete from public.gone_reports where machine_id = p_id;
  return true;
end $$;

create function public.af_mark(p_id text, p_lat double precision, p_lng double precision, p_works boolean) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare v_at timestamptz;
begin
  insert into public.marks (machine_id, lat, lng, works) values (p_id, p_lat, p_lng, p_works)
  on conflict (machine_id) do update set works = excluded.works, updated_at = now() returning updated_at into v_at;
  if p_works then delete from public.gone_reports where machine_id = p_id; end if;
  return v_at;
end $$;

create function public.af_gone(p_id text, p_lat double precision, p_lng double precision, p_gone boolean, p_key text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_hash bytea := public.af_hash(p_key);
begin
  if p_gone then
    insert into public.gone_reports (machine_id, reporter_hash, lat, lng) values (p_id, v_hash, p_lat, p_lng) on conflict do nothing;
  else
    delete from public.gone_reports where machine_id = p_id and reporter_hash = v_hash;
  end if;
  return true;
end $$;

revoke execute on function public.af_hash(text) from public, anon, authenticated;
revoke execute on function public.af_area(double precision, double precision, double precision, double precision, text),
  public.af_add(double precision, double precision, text, text, boolean, boolean, text), public.af_delete(text, text),
  public.af_mark(text, double precision, double precision, boolean), public.af_gone(text, double precision, double precision, boolean, text) from public;
grant execute on function public.af_area(double precision, double precision, double precision, double precision, text),
  public.af_add(double precision, double precision, text, text, boolean, boolean, text), public.af_delete(text, text),
  public.af_mark(text, double precision, double precision, boolean), public.af_gone(text, double precision, double precision, boolean, text) to anon, authenticated;
