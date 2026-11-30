-- Safe-update is enabled on the live database, so every DELETE needs a WHERE clause.
create or replace function public.initialize_loot_priority()
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_loot_owner() then raise exception 'Guild owner access required'; end if;
  perform 1 from public.loot_priority_settings where id = true and initial_shuffle_at is null for update;
  if not found then raise exception 'Initial priority order was already set'; end if;
  perform pg_catalog.pg_advisory_xact_lock(41995731);
  if (select count(*) from public.loot_priority) < 2 then raise exception 'Add at least two guild members before setting priority'; end if;
  delete from public.loot_priority where position > 0;
  insert into public.loot_priority (user_id, position)
  select user_id, row_number() over (order by random()) from public.loot_members;
  update public.loot_priority_settings set initial_shuffle_at = now(), initial_shuffle_by = auth.uid() where id = true;
end;
$$;

create or replace function public.set_loot_priority_order(ordered_user_ids uuid[])
returns void language plpgsql security definer set search_path = '' as $$
declare existing_user_ids uuid[];
begin
  if not public.is_loot_owner() then raise exception 'Guild owner access required'; end if;
  if ordered_user_ids is null then raise exception 'Priority order is required'; end if;
  perform pg_catalog.pg_advisory_xact_lock(41995731);
  select pg_catalog.array_agg(user_id order by user_id) into existing_user_ids from public.loot_priority;
  if coalesce(pg_catalog.array_length(ordered_user_ids, 1), 0)
      <> coalesce(pg_catalog.array_length(existing_user_ids, 1), 0)
     or (select pg_catalog.array_agg(user_id order by user_id)
         from pg_catalog.unnest(ordered_user_ids) as x(user_id)) is distinct from existing_user_ids
     or (select count(distinct user_id) from pg_catalog.unnest(ordered_user_ids) as x(user_id))
        <> coalesce(pg_catalog.array_length(existing_user_ids, 1), 0) then
    raise exception 'Priority order must contain every guild member exactly once';
  end if;
  delete from public.loot_priority where position > 0;
  insert into public.loot_priority (user_id, position)
    select user_id, ordinal::integer
    from pg_catalog.unnest(ordered_user_ids) with ordinality as ranked(user_id, ordinal);
end;
$$;

-- A drop is awarded after reservations close. Keep the same per-item priority check.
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
  if not exists (select 1 from public.loot_priority_settings where id = true and initial_shuffle_at is not null) then
    raise exception 'Initialize the guild priority order before awarding loot';
  end if;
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
end;
$$;
