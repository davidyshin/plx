-- Priority is guidance when a higher-ranked player passes on a drop.
-- The selected winner still moves to the bottom of the persistent list.
create or replace function public.award_reserved_loot(reserve_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare chosen public.loot_reservations%rowtype;
declare chosen_raid_id uuid;
declare ordered_users uuid[];
begin
  if not public.is_loot_officer() then raise exception 'Officer access required'; end if;
  select raid_id into chosen_raid_id from public.loot_reservations where id = reserve_id;
  if chosen_raid_id is null then raise exception 'Reservation not found'; end if;
  perform 1 from public.loot_raids where id = chosen_raid_id and status in ('open', 'closed') for update;
  if not found then raise exception 'Open reservations before awarding loot'; end if;
  perform pg_catalog.pg_advisory_xact_lock(41995731);
  select * into chosen from public.loot_reservations where id = reserve_id for update;
  if not found then raise exception 'Reservation not found'; end if;
  if chosen.fulfilled_at is not null then raise exception 'This reservation was already awarded'; end if;
  if not exists (select 1 from public.loot_priority where user_id = chosen.user_id) then
    raise exception 'The selected reserver is missing from the guild priority list';
  end if;
  update public.loot_reservations set fulfilled_at = now(), awarded_by = auth.uid() where id = reserve_id;
  select pg_catalog.array_agg(user_id order by (user_id = chosen.user_id), position)
    into ordered_users from public.loot_priority;
  delete from public.loot_priority where position > 0;
  insert into public.loot_priority (user_id, position)
  select user_id, ordinal::int from pg_catalog.unnest(ordered_users) with ordinality as ranked(user_id, ordinal);
  update public.loot_priority_settings
  set initial_shuffle_at = now(), initial_shuffle_by = auth.uid()
  where id = true and initial_shuffle_at is null;
end;
$$;
