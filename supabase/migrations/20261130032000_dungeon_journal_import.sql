-- Keep Dungeon Journal imports distinct from Everloot reports.
alter table public.loot_items drop constraint loot_items_source_check;
alter table public.loot_items add constraint loot_items_source_check
  check (source in ('manual', 'blizzard', 'everloot', 'dungeonjournal'));
alter table public.loot_catalog_instances drop constraint loot_catalog_instances_source_check;
alter table public.loot_catalog_instances add constraint loot_catalog_instances_source_check
  check (source in ('everloot', 'dungeonjournal'));
alter table public.loot_catalog_items add column source text not null default 'everloot'
  check (source in ('everloot', 'dungeonjournal'));

create or replace function public.copy_loot_catalog_to_event(target_event_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare copied integer;
begin
  insert into public.loot_items (raid_id, name, boss_name, wow_item_id, icon_url, source)
  select target_event_id, ci.name, ci.boss_name, ci.wow_item_id, ci.icon_url, ci.source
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

create or replace function public.import_dungeon_journal(payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare inst jsonb;
declare boss jsonb;
declare item jsonb;
declare catalog_id uuid;
declare event_row record;
declare imported_instances integer := 0;
declare imported_bosses integer := 0;
declare imported_items integer := 0;
declare name_value text;
declare boss_name text;
declare item_name text;
declare item_id integer;
declare npc_id integer;
begin
  if not public.is_loot_developer() then raise exception 'Developer access required'; end if;
  if payload is null or pg_catalog.jsonb_typeof(payload) <> 'array'
     or pg_catalog.jsonb_array_length(payload) > 80 then raise exception 'Invalid Dungeon Journal file'; end if;
  perform pg_catalog.pg_advisory_xact_lock(41995732);
  for inst in select value from pg_catalog.jsonb_array_elements(payload) loop
    name_value := pg_catalog.btrim(inst->>'name');
    if pg_catalog.char_length(name_value) not between 2 and 100
       or pg_catalog.jsonb_typeof(inst->'bosses') <> 'array'
       or pg_catalog.jsonb_array_length(inst->'bosses') > 100 then
      raise exception 'Invalid Dungeon Journal instance';
    end if;
    insert into public.loot_catalog_instances (content_type, name, source, synced_at)
      values ('dungeon', name_value, 'dungeonjournal', now())
      on conflict (content_type, name) do update
        set source = 'dungeonjournal', synced_at = now()
      returning id into catalog_id;
    imported_instances := imported_instances + 1;
    for boss in select value from pg_catalog.jsonb_array_elements(inst->'bosses') loop
      boss_name := pg_catalog.btrim(boss->>'name');
      npc_id := nullif(boss->>'npc_id', '')::integer;
      if pg_catalog.char_length(boss_name) not between 2 and 100
         or (npc_id is not null and npc_id <= 0)
         or pg_catalog.jsonb_typeof(boss->'items') <> 'array'
         or pg_catalog.jsonb_array_length(boss->'items') > 500 then
        raise exception 'Invalid Dungeon Journal boss';
      end if;
      insert into public.loot_catalog_bosses (instance_id, name, npc_id, last_seen_at)
        values (catalog_id, boss_name, npc_id, now())
        on conflict (instance_id, name) do update
          set npc_id = coalesce(excluded.npc_id, public.loot_catalog_bosses.npc_id), last_seen_at = now();
      imported_bosses := imported_bosses + 1;
      for item in select value from pg_catalog.jsonb_array_elements(boss->'items') loop
        item_name := pg_catalog.btrim(item->>'name');
        item_id := (item->>'wow_item_id')::integer;
        if pg_catalog.char_length(item_name) not between 2 and 120 or item_id <= 0 then
          raise exception 'Invalid Dungeon Journal item';
        end if;
        insert into public.loot_catalog_items (instance_id, boss_name, name, wow_item_id, source, last_seen_at)
          values (catalog_id, boss_name, item_name, item_id, 'dungeonjournal', now())
          on conflict (instance_id, name, boss_name) do update
            set wow_item_id = excluded.wow_item_id, source = 'dungeonjournal', last_seen_at = now();
        imported_items := imported_items + 1;
      end loop;
    end loop;
    for event_row in select id from public.loot_raids
      where content_type = 'dungeon' and pg_catalog.lower(instance_name) = pg_catalog.lower(name_value)
        and status <> 'closed' loop
      insert into public.loot_event_bosses (raid_id, encounter_id, npc_id, name, icon_url)
      select event_row.id, b.encounter_id, b.npc_id, b.name, b.icon_url
      from public.loot_catalog_bosses b where b.instance_id = catalog_id
      on conflict (raid_id, name) do update
        set npc_id = coalesce(excluded.npc_id, public.loot_event_bosses.npc_id),
            icon_url = coalesce(excluded.icon_url, public.loot_event_bosses.icon_url);
      perform public.copy_loot_catalog_to_event(event_row.id);
    end loop;
  end loop;
  return pg_catalog.jsonb_build_object('instances', imported_instances, 'bosses', imported_bosses, 'items', imported_items);
end;
$$;
revoke execute on function public.import_dungeon_journal(jsonb) from public, anon, authenticated;
grant execute on function public.import_dungeon_journal(jsonb) to authenticated;
