-- Everloot imports are shared between events. Event items remain snapshots for
-- reservations and award history.
create table public.loot_catalog_instances (
  id uuid primary key default gen_random_uuid(),
  content_type text not null check (content_type in ('raid', 'dungeon')),
  name text not null check (char_length(name) between 2 and 100),
  source text not null default 'everloot' check (source = 'everloot'),
  synced_at timestamptz not null default now(),
  data_as_of timestamptz,
  unique (content_type, name)
);

create table public.loot_catalog_items (
  id uuid primary key default gen_random_uuid(),
  instance_id uuid not null references public.loot_catalog_instances(id) on delete cascade,
  boss_name text not null default '' check (char_length(boss_name) <= 100),
  name text not null check (char_length(name) between 2 and 120),
  wow_item_id integer check (wow_item_id > 0),
  icon_url text check (icon_url is null or icon_url like 'https://%'),
  last_seen_at timestamptz not null default now(),
  unique (instance_id, name, boss_name)
);
create index loot_catalog_items_instance_boss_idx on public.loot_catalog_items (instance_id, boss_name, name);

alter table public.loot_catalog_instances enable row level security;
alter table public.loot_catalog_items enable row level security;
create policy "Members can view catalog instances" on public.loot_catalog_instances
  for select to authenticated using (public.is_loot_member());
create policy "Members can view catalog items" on public.loot_catalog_items
  for select to authenticated using (public.is_loot_member());
grant select on public.loot_catalog_instances, public.loot_catalog_items to authenticated;

create or replace function public.copy_loot_catalog_to_event(target_event_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare copied integer;
begin
  insert into public.loot_items (raid_id, name, boss_name, wow_item_id, icon_url, source)
  select target_event_id, ci.name, ci.boss_name, ci.wow_item_id, ci.icon_url, 'everloot'
  from public.loot_raids e
  join public.loot_catalog_instances c
    on c.content_type = e.content_type and pg_catalog.lower(c.name) = pg_catalog.lower(e.instance_name)
  join public.loot_catalog_items ci on ci.instance_id = c.id
  where e.id = target_event_id
  on conflict (raid_id, name, boss_name) do nothing;
  get diagnostics copied = row_count;
  return copied;
end;
$$;
revoke execute on function public.copy_loot_catalog_to_event(uuid) from public, anon, authenticated;

create or replace function public.populate_event_from_catalog()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.copy_loot_catalog_to_event(new.id);
  return new;
end;
$$;
revoke execute on function public.populate_event_from_catalog() from public, anon, authenticated;
create trigger populate_event_from_catalog_after_insert
  after insert on public.loot_raids for each row execute function public.populate_event_from_catalog();
create trigger populate_event_from_catalog_after_instance_change
  after update of instance_name, content_type on public.loot_raids for each row
  when (old.instance_name is distinct from new.instance_name or old.content_type is distinct from new.content_type)
  execute function public.populate_event_from_catalog();

create or replace function public.sync_everloot_catalog(
  target_event_id uuid, source_instance_name text, entries jsonb, reported_at timestamptz default null
)
returns integer language plpgsql security definer set search_path = '' as $$
declare target_event public.loot_raids%rowtype;
declare catalog_id uuid;
declare added integer;
begin
  if not public.is_loot_developer() then raise exception 'Developer access required'; end if;
  if entries is null or pg_catalog.jsonb_typeof(entries) <> 'array' then raise exception 'Invalid catalog payload'; end if;
  if pg_catalog.jsonb_array_length(entries) > 1500 then raise exception 'Catalog payload is too large'; end if;
  if pg_catalog.char_length(source_instance_name) not between 2 and 100 then raise exception 'Invalid instance name'; end if;
  perform pg_catalog.pg_advisory_xact_lock(41995732);
  select * into target_event from public.loot_raids where id = target_event_id for update;
  if not found or target_event.status = 'closed' then raise exception 'Event not available for sync'; end if;
  insert into public.loot_catalog_instances (content_type, name, synced_at, data_as_of)
    values (target_event.content_type, pg_catalog.btrim(source_instance_name), now(), reported_at)
    on conflict (content_type, name) do update
      set synced_at = excluded.synced_at, data_as_of = excluded.data_as_of
    returning id into catalog_id;

  insert into public.loot_catalog_items (instance_id, name, boss_name, wow_item_id, icon_url, last_seen_at)
  select distinct on (pg_catalog.btrim(x.name), pg_catalog.btrim(coalesce(x.boss_name, '')))
    catalog_id, pg_catalog.btrim(x.name), pg_catalog.btrim(coalesce(x.boss_name, '')),
    x.wow_item_id, x.icon_url, now()
  from pg_catalog.jsonb_to_recordset(entries) as x(name text, boss_name text, wow_item_id integer, icon_url text)
  where pg_catalog.char_length(pg_catalog.btrim(x.name)) between 2 and 120
    and pg_catalog.char_length(pg_catalog.btrim(coalesce(x.boss_name, ''))) <= 100
    and (x.wow_item_id is null or x.wow_item_id > 0)
    and (x.icon_url is null or x.icon_url like 'https://%')
  order by pg_catalog.btrim(x.name), pg_catalog.btrim(coalesce(x.boss_name, ''))
  on conflict (instance_id, name, boss_name) do update
    set wow_item_id = excluded.wow_item_id, icon_url = excluded.icon_url, last_seen_at = now();

  insert into public.loot_items (raid_id, name, boss_name, wow_item_id, icon_url, source)
  select target_event_id, ci.name, ci.boss_name, ci.wow_item_id, ci.icon_url, 'everloot'
  from public.loot_catalog_items ci where ci.instance_id = catalog_id
  on conflict (raid_id, name, boss_name) do nothing;
  get diagnostics added = row_count;
  return added;
end;
$$;
revoke execute on function public.sync_everloot_catalog(uuid, text, jsonb, timestamptz) from public, anon, authenticated;
grant execute on function public.sync_everloot_catalog(uuid, text, jsonb, timestamptz) to authenticated;
