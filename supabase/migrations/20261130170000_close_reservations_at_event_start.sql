-- The scheduled start time is the reservation cutoff for raids and dungeons.
-- This trigger runs on every insert, including requests from a stale browser tab.
create or replace function public.check_loot_reservation()
returns trigger language plpgsql security definer set search_path = '' as $$
declare selected_raid public.loot_raids%rowtype;
begin
  select * into selected_raid from public.loot_raids where id = new.raid_id for update;
  if not found then raise exception 'Event not found'; end if;
  if selected_raid.status <> 'open' then raise exception 'Reservations are only available for the open event'; end if;
  if selected_raid.starts_at <= pg_catalog.clock_timestamp() then
    raise exception 'Reservations closed when this event started';
  end if;
  if not exists (select 1 from public.loot_items where id = new.item_id and raid_id = new.raid_id) then
    raise exception 'Item does not belong to this event';
  end if;
  if (select count(*) from public.loot_reservations where raid_id = new.raid_id and user_id = new.user_id) >= selected_raid.reserve_limit then
    raise exception 'Reserve limit reached';
  end if;
  new.character_name := (select character_name from public.loot_profiles where user_id = new.user_id);
  if new.character_name is null then raise exception 'Set your character and class before reserving'; end if;
  return new;
end;
$$;
