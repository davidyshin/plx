-- The old event-to-event copy included manually added items and could mask
-- changes in the shared confirmed catalog.
drop trigger if exists copy_loot_items_on_event on public.loot_raids;
drop function if exists public.copy_loot_event_items();

create table public.loot_catalog_bosses (
  id uuid primary key default gen_random_uuid(),
  instance_id uuid not null references public.loot_catalog_instances(id) on delete cascade,
  npc_id integer not null check (npc_id > 0),
  name text not null check (char_length(name) between 2 and 100),
  icon_url text check (icon_url is null or icon_url like 'https://%'),
  last_seen_at timestamptz not null default now(),
  unique (instance_id, name)
);
create index loot_catalog_bosses_instance_idx on public.loot_catalog_bosses (instance_id, name);

create table public.loot_event_bosses (
  id uuid primary key default gen_random_uuid(),
  raid_id uuid not null references public.loot_raids(id) on delete cascade,
  npc_id integer not null check (npc_id > 0),
  name text not null check (char_length(name) between 2 and 100),
  icon_url text check (icon_url is null or icon_url like 'https://%'),
  unique (raid_id, name)
);
create index loot_event_bosses_raid_idx on public.loot_event_bosses (raid_id, name);

alter table public.loot_catalog_bosses enable row level security;
alter table public.loot_event_bosses enable row level security;
create policy "Members can view catalog bosses" on public.loot_catalog_bosses
  for select to authenticated using (public.is_loot_member());
create policy "Members can view event bosses" on public.loot_event_bosses
  for select to authenticated using (public.is_loot_member());
grant select on public.loot_catalog_bosses, public.loot_event_bosses to authenticated;

create or replace function public.copy_loot_bosses_to_event(target_event_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare copied integer;
begin
  insert into public.loot_event_bosses (raid_id, npc_id, name, icon_url)
  select target_event_id, cb.npc_id, cb.name, cb.icon_url
  from public.loot_raids e
  join public.loot_catalog_instances c
    on c.content_type = e.content_type and pg_catalog.lower(c.name) = pg_catalog.lower(e.instance_name)
  join public.loot_catalog_bosses cb on cb.instance_id = c.id
  where e.id = target_event_id
  on conflict (raid_id, name) do nothing;
  get diagnostics copied = row_count;
  return copied;
end;
$$;
revoke execute on function public.copy_loot_bosses_to_event(uuid) from public, anon, authenticated;

create or replace function public.populate_event_from_catalog()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.copy_loot_bosses_to_event(new.id);
  perform public.copy_loot_catalog_to_event(new.id);
  return new;
end;
$$;
revoke execute on function public.populate_event_from_catalog() from public, anon, authenticated;

create or replace function public.sync_everloot_catalog_with_bosses(
  target_event_id uuid, source_instance_name text, entries jsonb, bosses jsonb,
  reported_at timestamptz default null
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare target_event public.loot_raids%rowtype;
declare catalog_id uuid;
declare added_items integer;
declare added_bosses integer;
begin
  if bosses is null or pg_catalog.jsonb_typeof(bosses) <> 'array'
     or pg_catalog.jsonb_array_length(bosses) > 100 then
    raise exception 'Invalid boss catalog payload';
  end if;
  added_items := public.sync_everloot_catalog(target_event_id, source_instance_name, entries, reported_at);
  select * into target_event from public.loot_raids where id = target_event_id;
  select id into catalog_id from public.loot_catalog_instances
    where content_type = target_event.content_type and name = pg_catalog.btrim(source_instance_name);
  if catalog_id is null then raise exception 'Catalog instance not found'; end if;

  insert into public.loot_catalog_bosses (instance_id, npc_id, name, icon_url, last_seen_at)
  select distinct on (pg_catalog.btrim(x.name))
    catalog_id, x.npc_id, pg_catalog.btrim(x.name), x.icon_url, now()
  from pg_catalog.jsonb_to_recordset(bosses) as x(npc_id integer, name text, icon_url text)
  where x.npc_id > 0 and pg_catalog.char_length(pg_catalog.btrim(x.name)) between 2 and 100
    and (x.icon_url is null or x.icon_url like 'https://%')
  order by pg_catalog.btrim(x.name), x.npc_id
  on conflict (instance_id, name) do update
    set npc_id = excluded.npc_id,
        icon_url = coalesce(excluded.icon_url, public.loot_catalog_bosses.icon_url),
        last_seen_at = now();

  insert into public.loot_event_bosses (raid_id, npc_id, name, icon_url)
  select target_event_id, cb.npc_id, cb.name, cb.icon_url
  from public.loot_catalog_bosses cb where cb.instance_id = catalog_id
  on conflict (raid_id, name) do update
    set npc_id = excluded.npc_id,
        icon_url = coalesce(excluded.icon_url, public.loot_event_bosses.icon_url);
  get diagnostics added_bosses = row_count;
  return pg_catalog.jsonb_build_object('items', added_items, 'bosses', added_bosses);
end;
$$;
revoke execute on function public.sync_everloot_catalog_with_bosses(uuid, text, jsonb, jsonb, timestamptz)
  from public, anon, authenticated;
grant execute on function public.sync_everloot_catalog_with_bosses(uuid, text, jsonb, jsonb, timestamptz)
  to authenticated;

create or replace function public.edit_loot_event(
  target_event_id uuid, new_title text, new_instance_name text, new_content_type text,
  new_starts_at timestamptz, new_reserve_limit integer
)
returns void language plpgsql security definer set search_path = '' as $$
declare current_event public.loot_raids%rowtype;
declare changing_instance boolean;
begin
  if not public.is_loot_officer() then raise exception 'Officer access required'; end if;
  select * into current_event from public.loot_raids where id = target_event_id for update;
  if not found then raise exception 'Event not found'; end if;
  changing_instance := pg_catalog.lower(current_event.instance_name) is distinct from pg_catalog.lower(new_instance_name)
    or current_event.content_type is distinct from new_content_type;
  if changing_instance then
    if exists (select 1 from public.loot_reservations
               where raid_id = target_event_id and fulfilled_at is not null) then
      raise exception 'The instance cannot change after loot has been awarded';
    end if;
    delete from public.loot_reservations where raid_id = target_event_id;
    delete from public.loot_items where raid_id = target_event_id;
    delete from public.loot_event_bosses where raid_id = target_event_id;
  end if;
  update public.loot_raids set title = new_title, instance_name = new_instance_name,
    content_type = new_content_type, starts_at = new_starts_at,
    reserve_limit = new_reserve_limit where id = target_event_id;
end;
$$;
revoke execute on function public.edit_loot_event(uuid, text, text, text, timestamptz, integer)
  from public, anon, authenticated;
grant execute on function public.edit_loot_event(uuid, text, text, text, timestamptz, integer)
  to authenticated;

-- Existing events can use any catalog already saved under their instance name.
insert into public.loot_event_bosses (raid_id, npc_id, name, icon_url)
select e.id, cb.npc_id, cb.name, cb.icon_url
from public.loot_raids e
join public.loot_catalog_instances c
  on c.content_type = e.content_type and pg_catalog.lower(c.name) = pg_catalog.lower(e.instance_name)
join public.loot_catalog_bosses cb on cb.instance_id = c.id
on conflict (raid_id, name) do nothing;
