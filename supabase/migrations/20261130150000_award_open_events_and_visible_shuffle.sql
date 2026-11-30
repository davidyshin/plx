-- Awarding a drop is allowed while reservations are open or after they close.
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
  perform 1 from public.loot_raids where id = chosen_raid_id and status in ('open', 'closed') for update;
  if not found then raise exception 'Open reservations before awarding loot'; end if;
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

-- A random draw can coincidentally reproduce the old order. Rotate it in that
-- rare case so the one-time action always produces a visible change.
create or replace function public.initialize_loot_priority()
returns void language plpgsql security definer set search_path = '' as $$
declare previous_users uuid[];
declare shuffled_users uuid[];
declare member_count integer;
begin
  if not public.is_loot_owner() then raise exception 'Guild owner access required'; end if;
  perform 1 from public.loot_priority_settings where id = true and initial_shuffle_at is null for update;
  if not found then raise exception 'Initial priority order was already set'; end if;
  perform pg_catalog.pg_advisory_xact_lock(41995731);
  select pg_catalog.array_agg(user_id order by position), count(*)
    into previous_users, member_count from public.loot_priority;
  if member_count < 2 then raise exception 'Add at least two guild members before setting priority'; end if;
  select pg_catalog.array_agg(user_id order by random())
    into shuffled_users from public.loot_priority;
  if shuffled_users = previous_users then
    shuffled_users := previous_users[2:member_count] || previous_users[1:1];
  end if;
  delete from public.loot_priority where position > 0;
  insert into public.loot_priority (user_id, position)
  select user_id, ordinal::int from pg_catalog.unnest(shuffled_users) with ordinality as ranked(user_id, ordinal);
  update public.loot_priority_settings set initial_shuffle_at = now(), initial_shuffle_by = auth.uid() where id = true;
end;
$$;
