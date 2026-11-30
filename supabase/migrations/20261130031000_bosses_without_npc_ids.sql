-- Everloot can corroborate an encounter name before it corroborates a
-- creature id. Preserve those bosses even when no NPC icon or drop edge exists.
alter table public.loot_catalog_bosses alter column npc_id drop not null;
alter table public.loot_event_bosses alter column npc_id drop not null;
alter table public.loot_catalog_bosses add column encounter_id integer check (encounter_id > 0);
alter table public.loot_event_bosses add column encounter_id integer check (encounter_id > 0);

create or replace function public.copy_loot_bosses_to_event(target_event_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare copied integer;
begin
  insert into public.loot_event_bosses (raid_id, encounter_id, npc_id, name, icon_url)
  select target_event_id, cb.encounter_id, cb.npc_id, cb.name, cb.icon_url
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

create or replace function public.sync_everloot_catalog_with_bosses(
  target_event_id uuid, source_instance_name text, entries jsonb, bosses jsonb,
  reported_at timestamptz default null
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare target_event public.loot_raids%rowtype;
declare catalog_id uuid;
declare added_items integer;
declare saved_bosses integer;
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

  insert into public.loot_catalog_bosses (instance_id, encounter_id, npc_id, name, icon_url, last_seen_at)
  select distinct on (pg_catalog.btrim(x.name))
    catalog_id, x.encounter_id, x.npc_id, pg_catalog.btrim(x.name), x.icon_url, now()
  from pg_catalog.jsonb_to_recordset(bosses) as x(encounter_id integer, npc_id integer, name text, icon_url text)
  where x.encounter_id > 0 and (x.npc_id is null or x.npc_id > 0)
    and pg_catalog.char_length(pg_catalog.btrim(x.name)) between 2 and 100
    and (x.icon_url is null or x.icon_url like 'https://%')
  order by pg_catalog.btrim(x.name), x.encounter_id
  on conflict (instance_id, name) do update
    set encounter_id = excluded.encounter_id,
        npc_id = coalesce(excluded.npc_id, public.loot_catalog_bosses.npc_id),
        icon_url = coalesce(excluded.icon_url, public.loot_catalog_bosses.icon_url),
        last_seen_at = now();

  insert into public.loot_event_bosses (raid_id, encounter_id, npc_id, name, icon_url)
  select target_event_id, cb.encounter_id, cb.npc_id, cb.name, cb.icon_url
  from public.loot_catalog_bosses cb where cb.instance_id = catalog_id
  on conflict (raid_id, name) do update
    set encounter_id = excluded.encounter_id,
        npc_id = coalesce(excluded.npc_id, public.loot_event_bosses.npc_id),
        icon_url = coalesce(excluded.icon_url, public.loot_event_bosses.icon_url);
  get diagnostics saved_bosses = row_count;
  return pg_catalog.jsonb_build_object('items', added_items, 'bosses', saved_bosses);
end;
$$;
revoke execute on function public.sync_everloot_catalog_with_bosses(uuid, text, jsonb, jsonb, timestamptz)
  from public, anon, authenticated;
grant execute on function public.sync_everloot_catalog_with_bosses(uuid, text, jsonb, jsonb, timestamptz)
  to authenticated;
