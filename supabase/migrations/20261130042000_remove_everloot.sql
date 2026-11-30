-- Retire the unused report source without touching reserved event loot.
drop function if exists public.sync_everloot_catalog_with_bosses(uuid, text, jsonb, jsonb, timestamptz);
drop function if exists public.sync_everloot_catalog(uuid, text, jsonb, timestamptz);
drop function if exists public.update_dungeon_journal_boss_art(jsonb);
delete from public.loot_catalog_instances where source = 'everloot';
update public.loot_catalog_bosses set icon_url = null where icon_url like 'https://assets.everloot.app/%';
update public.loot_event_bosses set icon_url = null where icon_url like 'https://assets.everloot.app/%';
alter table public.loot_catalog_instances alter column source set default 'dungeonjournal';
alter table public.loot_catalog_instances drop constraint loot_catalog_instances_source_check;
alter table public.loot_catalog_instances add constraint loot_catalog_instances_source_check check (source = 'dungeonjournal');
alter table public.loot_catalog_items alter column source set default 'dungeonjournal';
alter table public.loot_catalog_items drop constraint loot_catalog_items_source_check;
alter table public.loot_catalog_items add constraint loot_catalog_items_source_check check (source = 'dungeonjournal');
alter table public.loot_items drop constraint loot_items_source_check;
alter table public.loot_items add constraint loot_items_source_check check (source in ('manual', 'blizzard', 'dungeonjournal'));
