-- A catalog refresh may identify a creature after the event already has its boss name.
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
  on conflict (raid_id, name) do update
    set encounter_id = coalesce(excluded.encounter_id, public.loot_event_bosses.encounter_id),
        npc_id = coalesce(excluded.npc_id, public.loot_event_bosses.npc_id),
        icon_url = coalesce(excluded.icon_url, public.loot_event_bosses.icon_url);
  get diagnostics copied = row_count;
  return copied;
end;
$$;
revoke execute on function public.copy_loot_bosses_to_event(uuid) from public, anon, authenticated;
