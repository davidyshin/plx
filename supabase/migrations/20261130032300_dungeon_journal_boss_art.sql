create or replace function public.update_dungeon_journal_boss_art(images jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare changed integer;
begin
  if not public.is_loot_developer() then raise exception 'Developer access required'; end if;
  if images is null or pg_catalog.jsonb_typeof(images) <> 'array'
     or pg_catalog.jsonb_array_length(images) > 500 then raise exception 'Invalid boss art'; end if;
  update public.loot_catalog_bosses b set icon_url = x.icon_url
  from pg_catalog.jsonb_to_recordset(images) as x(npc_id integer, icon_url text)
  where b.npc_id = x.npc_id and x.npc_id > 0
    and x.icon_url like 'https://assets.everloot.app/%';
  get diagnostics changed = row_count;
  update public.loot_event_bosses b set icon_url = x.icon_url
  from pg_catalog.jsonb_to_recordset(images) as x(npc_id integer, icon_url text)
  where b.npc_id = x.npc_id and x.npc_id > 0
    and x.icon_url like 'https://assets.everloot.app/%';
  return changed;
end;
$$;
revoke execute on function public.update_dungeon_journal_boss_art(jsonb) from public, anon, authenticated;
grant execute on function public.update_dungeon_journal_boss_art(jsonb) to authenticated;
