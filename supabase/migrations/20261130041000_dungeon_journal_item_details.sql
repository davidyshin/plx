alter table public.loot_catalog_items add column details jsonb
  check (details is null or pg_catalog.jsonb_typeof(details) = 'object');
alter table public.loot_items add column details jsonb
  check (details is null or pg_catalog.jsonb_typeof(details) = 'object');

create or replace function public.copy_loot_catalog_to_event(target_event_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare copied integer;
begin
  insert into public.loot_items (raid_id, name, boss_name, wow_item_id, icon_url, source, details)
  select target_event_id, ci.name, ci.boss_name, ci.wow_item_id, ci.icon_url, ci.source, ci.details
  from public.loot_raids e
  join public.loot_catalog_instances c
    on c.content_type = e.content_type and pg_catalog.lower(c.name) = pg_catalog.lower(e.instance_name)
  join public.loot_catalog_items ci on ci.instance_id = c.id
  where e.id = target_event_id
  on conflict (raid_id, name, boss_name) do update
    set details = excluded.details;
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
declare rare_value boolean;
declare item_details jsonb;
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
      rare_value := coalesce((boss->>'is_rare')::boolean, false);
      if pg_catalog.char_length(boss_name) not between 2 and 100
         or (npc_id is not null and npc_id <= 0)
         or pg_catalog.jsonb_typeof(boss->'items') <> 'array'
         or pg_catalog.jsonb_array_length(boss->'items') > 500 then
        raise exception 'Invalid Dungeon Journal boss';
      end if;
      insert into public.loot_catalog_bosses (instance_id, name, npc_id, is_rare, last_seen_at)
        values (catalog_id, boss_name, npc_id, rare_value, now())
        on conflict (instance_id, name) do update
          set npc_id = coalesce(excluded.npc_id, public.loot_catalog_bosses.npc_id),
              is_rare = excluded.is_rare, last_seen_at = now();
      imported_bosses := imported_bosses + 1;
      for item in select value from pg_catalog.jsonb_array_elements(boss->'items') loop
        item_name := pg_catalog.btrim(item->>'name');
        item_id := (item->>'wow_item_id')::integer;
        item_details := item->'details';
        if pg_catalog.char_length(item_name) not between 2 and 120 or item_id <= 0
           or (item_details is not null and
             (pg_catalog.jsonb_typeof(item_details) <> 'object'
              or pg_catalog.char_length(coalesce(item_details->>'slot', '')) > 100
              or pg_catalog.char_length(coalesce(item_details->>'note', '')) > 300
              or (item_details ? 'quality' and
                (item_details->>'quality')::integer not between 0 and 7))) then
          raise exception 'Invalid Dungeon Journal item';
        end if;
        insert into public.loot_catalog_items (instance_id, boss_name, name, wow_item_id, source, details, last_seen_at)
          values (catalog_id, boss_name, item_name, item_id, 'dungeonjournal', item_details, now())
          on conflict on constraint loot_catalog_items_instance_id_name_boss_name_key do update
            set wow_item_id = excluded.wow_item_id, source = 'dungeonjournal',
                details = excluded.details, last_seen_at = now();
        imported_items := imported_items + 1;
      end loop;
    end loop;
    for event_row in select id from public.loot_raids
      where content_type = 'dungeon' and pg_catalog.lower(instance_name) = pg_catalog.lower(name_value)
        and status <> 'closed' loop
      perform public.copy_loot_bosses_to_event(event_row.id);
      perform public.copy_loot_catalog_to_event(event_row.id);
    end loop;
  end loop;
  return pg_catalog.jsonb_build_object('instances', imported_instances, 'bosses', imported_bosses, 'items', imported_items);
end;
$$;
revoke execute on function public.import_dungeon_journal(jsonb) from public, anon, authenticated;
grant execute on function public.import_dungeon_journal(jsonb) to authenticated;
