-- The roster has a valid priority order as soon as members sign in. A manual
-- save or the first award makes that order permanent and disables the shuffle.
create or replace function public.set_loot_priority_order_checked(
  ordered_user_ids uuid[], expected_user_ids uuid[]
)
returns void language plpgsql security definer set search_path = '' as $$
declare current_user_ids uuid[];
begin
  if not public.is_loot_owner() then raise exception 'Guild owner access required'; end if;
  perform pg_catalog.pg_advisory_xact_lock(41995731);
  select pg_catalog.array_agg(user_id order by position) into current_user_ids from public.loot_priority;
  if current_user_ids is distinct from expected_user_ids then
    raise exception 'Priority changed while you were editing. Reset changes and try again';
  end if;
  perform public.set_loot_priority_order(ordered_user_ids);
  update public.loot_priority_settings
  set initial_shuffle_at = now(), initial_shuffle_by = auth.uid()
  where id = true and initial_shuffle_at is null;
end;
$$;

create or replace function public.award_reserved_loot(reserve_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare chosen public.loot_reservations%rowtype;
declare chosen_raid_id uuid;
declare highest_eligible_user_id uuid;
declare ordered_users uuid[];
begin
  if not public.is_loot_officer() then raise exception 'Officer access required'; end if;
  select raid_id into chosen_raid_id from public.loot_reservations where id = reserve_id;
  if chosen_raid_id is null then raise exception 'Reservation not found'; end if;
  perform 1 from public.loot_raids where id = chosen_raid_id and status = 'closed' for update;
  if not found then raise exception 'Close reservations before awarding loot'; end if;
  perform pg_catalog.pg_advisory_xact_lock(41995731);
  select * into chosen from public.loot_reservations where id = reserve_id for update;
  if not found then raise exception 'Reservation not found'; end if;
  if chosen.fulfilled_at is not null then raise exception 'This reservation was already awarded'; end if;
  select r.user_id into highest_eligible_user_id
  from public.loot_reservations r
  join public.loot_priority p on p.user_id = r.user_id
  where r.raid_id = chosen.raid_id and r.item_id = chosen.item_id and r.fulfilled_at is null
  order by p.position
  limit 1;
  if chosen.user_id is distinct from highest_eligible_user_id then
    raise exception 'The highest-priority eligible reserver must receive this drop';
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
