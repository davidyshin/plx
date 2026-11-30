-- Only the guild owner can remove an event. Awarded loot remains permanent history.
create or replace function public.delete_loot_event(target_event_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_loot_owner() then
    raise exception 'Guild owner access required';
  end if;

  perform 1 from public.loot_raids where id = target_event_id for update;
  if not found then
    raise exception 'Event not found';
  end if;

  if exists (
    select 1 from public.loot_reservations
    where raid_id = target_event_id and fulfilled_at is not null
  ) then
    raise exception 'Events with awarded loot cannot be deleted';
  end if;

  delete from public.loot_reservations where raid_id = target_event_id;
  delete from public.loot_items where raid_id = target_event_id;
  delete from public.loot_raids where id = target_event_id;
end;
$$;

revoke execute on function public.delete_loot_event(uuid) from public, anon, authenticated;
grant execute on function public.delete_loot_event(uuid) to authenticated;
