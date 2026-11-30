-- Keep event identity and already reserved loot consistent across direct table updates.
create or replace function public.validate_loot_event_status()
returns trigger language plpgsql set search_path = '' as $$
declare largest_reserve_count integer;
begin
  if old.id is distinct from new.id or old.created_by is distinct from new.created_by then
    raise exception 'Event identity cannot be changed';
  end if;
  if (old.status = 'closed' and new.status <> 'closed')
    or (old.status = 'open' and new.status = 'upcoming') then
    raise exception 'This event cannot be reopened or moved back to upcoming';
  end if;
  if (pg_catalog.lower(old.instance_name) is distinct from pg_catalog.lower(new.instance_name)
      or old.content_type is distinct from new.content_type)
    and (exists (select 1 from public.loot_items where raid_id = old.id)
      or exists (select 1 from public.loot_reservations where raid_id = old.id)) then
    raise exception 'Clear this event''s old loot before changing its instance';
  end if;
  select coalesce(max(reserve_count), 0) into largest_reserve_count
  from (
    select count(*)::integer as reserve_count
    from public.loot_reservations where raid_id = old.id group by user_id
  ) per_member;
  if new.reserve_limit < largest_reserve_count then
    raise exception 'Reserve limit cannot be lower than existing reservations per member';
  end if;
  return new;
end;
$$;

create or replace function public.edit_loot_event(
  target_event_id uuid,
  new_title text,
  new_instance_name text,
  new_content_type text,
  new_starts_at timestamptz,
  new_reserve_limit integer
)
returns void language plpgsql security definer set search_path = '' as $$
declare current_event public.loot_raids%rowtype;
declare changing_instance boolean;
begin
  if not public.is_loot_officer() then
    raise exception 'Officer access required';
  end if;

  select * into current_event from public.loot_raids
  where id = target_event_id for update;
  if not found then
    raise exception 'Event not found';
  end if;

  changing_instance := pg_catalog.lower(current_event.instance_name) is distinct from pg_catalog.lower(new_instance_name)
    or current_event.content_type is distinct from new_content_type;
  if changing_instance then
    if exists (
      select 1 from public.loot_reservations
      where raid_id = target_event_id and fulfilled_at is not null
    ) then
      raise exception 'The instance cannot change after loot has been awarded';
    end if;
    delete from public.loot_reservations where raid_id = target_event_id;
    delete from public.loot_items where raid_id = target_event_id;
  end if;

  update public.loot_raids set
    title = new_title,
    instance_name = new_instance_name,
    content_type = new_content_type,
    starts_at = new_starts_at,
    reserve_limit = new_reserve_limit
  where id = target_event_id;
end;
$$;

revoke execute on function public.edit_loot_event(uuid, text, text, text, timestamptz, integer) from public, anon, authenticated;
grant execute on function public.edit_loot_event(uuid, text, text, text, timestamptz, integer) to authenticated;
