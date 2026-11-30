create table public.loot_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(display_name) between 2 and 80),
  role text not null default 'member' check (role in ('member', 'officer', 'developer')),
  joined_at timestamptz not null default now()
);

create table public.loot_access_requests (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(display_name) between 2 and 80),
  requested_at timestamptz not null default now()
);

create or replace function public.is_loot_member()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.loot_members where user_id = (select auth.uid()));
$$;

create or replace function public.is_loot_officer()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.loot_members where user_id = (select auth.uid()) and role in ('officer', 'developer'));
$$;

create or replace function public.is_loot_developer()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.loot_members where user_id = (select auth.uid()) and role = 'developer');
$$;

create or replace function public.is_loot_owner()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_loot_developer() and exists (
    select 1 from auth.identities
    where user_id = (select auth.uid())
      and provider = 'discord'
      and provider_id = '110915760951459840'
  );
$$;

revoke all on function public.is_loot_member() from public;
revoke all on function public.is_loot_officer() from public;
revoke all on function public.is_loot_developer() from public;
revoke all on function public.is_loot_owner() from public;
grant execute on function public.is_loot_member() to authenticated;
grant execute on function public.is_loot_officer() to authenticated;
grant execute on function public.is_loot_developer() to authenticated;
grant execute on function public.is_loot_owner() to authenticated;

create table public.loot_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  character_name text not null check (char_length(character_name) between 2 and 40),
  class_name text not null check (class_name in ('Druid', 'Hunter', 'Mage', 'Paladin', 'Priest', 'Rogue', 'Shaman', 'Warlock', 'Warrior')),
  updated_at timestamptz not null default now()
);

create table public.loot_raids (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 3 and 100),
  instance_name text not null check (char_length(instance_name) between 2 and 100),
  content_type text not null default 'raid' check (content_type in ('raid', 'dungeon')),
  starts_at timestamptz not null,
  reserve_limit int not null default 2 check (reserve_limit between 1 and 10),
  status text not null default 'upcoming' check (status in ('upcoming', 'open', 'closed')),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);
create unique index one_open_loot_event on public.loot_raids (status) where status = 'open';

create or replace function public.validate_loot_event_status()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (old.status = 'closed' and new.status <> 'closed')
    or (old.status = 'open' and new.status = 'upcoming') then
    raise exception 'This event cannot be reopened or moved back to upcoming';
  end if;
  return new;
end;
$$;
create trigger validate_loot_event_status_before_update before update on public.loot_raids
for each row execute function public.validate_loot_event_status();

create table public.loot_items (
  id uuid primary key default gen_random_uuid(),
  raid_id uuid not null references public.loot_raids(id) on delete cascade,
  name text not null check (char_length(name) between 2 and 120),
  boss_name text not null default '' check (char_length(boss_name) <= 100),
  wow_item_id int check (wow_item_id > 0),
  icon_url text check (icon_url is null or icon_url like 'https://%'),
  source text not null default 'manual' check (source in ('manual', 'blizzard', 'everloot')),
  created_at timestamptz not null default now(),
  unique (raid_id, name, boss_name)
);

create table public.loot_reservations (
  id uuid primary key default gen_random_uuid(),
  raid_id uuid not null references public.loot_raids(id) on delete cascade,
  item_id uuid not null references public.loot_items(id) on delete restrict,
  user_id uuid not null references auth.users(id) on delete cascade,
  character_name text not null check (char_length(character_name) between 2 and 40),
  created_at timestamptz not null default now(),
  fulfilled_at timestamptz,
  awarded_by uuid references auth.users(id),
  check ((fulfilled_at is null) = (awarded_by is null)),
  unique (raid_id, item_id, user_id)
);

create table public.loot_priority (
  user_id uuid primary key references public.loot_members(user_id) on delete cascade,
  position int not null check (position > 0),
  unique (position)
);

create or replace function public.add_member_to_loot_priority()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(41995731);
  insert into public.loot_priority (user_id, position)
  select new.user_id, coalesce(max(position), 0) + 1 from public.loot_priority;
  return new;
end;
$$;
create trigger add_member_to_loot_priority_after_insert after insert on public.loot_members
for each row execute function public.add_member_to_loot_priority();

create table public.loot_priority_settings (
  id boolean primary key default true check (id),
  initial_shuffle_at timestamptz,
  initial_shuffle_by uuid references auth.users(id)
);
insert into public.loot_priority_settings (id) values (true);

create or replace function public.check_loot_reservation()
returns trigger language plpgsql security definer set search_path = '' as $$
declare selected_raid public.loot_raids%rowtype;
begin
  select * into selected_raid from public.loot_raids where id = new.raid_id for update;
  if not found then raise exception 'Event not found'; end if;
  if selected_raid.status <> 'open' then raise exception 'Reservations are only available for the open event'; end if;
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
create trigger check_loot_reservation_before_insert before insert on public.loot_reservations
for each row execute function public.check_loot_reservation();

create or replace function public.prevent_fulfilled_reserve_delete()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.fulfilled_at is not null then raise exception 'Awarded loot cannot be unreserved'; end if;
  return old;
end;
$$;
create trigger prevent_fulfilled_reserve_delete before delete on public.loot_reservations
for each row execute function public.prevent_fulfilled_reserve_delete();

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
  perform 1 from public.loot_raids where id = chosen_raid_id and status = 'open' for update;
  if not found then raise exception 'Only open events can award loot'; end if;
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
  select array_agg(user_id order by (user_id = chosen.user_id), position)
    into ordered_users from public.loot_priority;
  delete from public.loot_priority;
  insert into public.loot_priority (user_id, position)
  select user_id, ordinal::int from unnest(ordered_users) with ordinality as ranked(user_id, ordinal);
end;
$$;
revoke all on function public.award_reserved_loot(uuid) from public;
grant execute on function public.award_reserved_loot(uuid) to authenticated;

create or replace function public.initialize_loot_priority()
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_loot_owner() then raise exception 'Guild owner access required'; end if;
  perform 1 from public.loot_priority_settings where id = true and initial_shuffle_at is null for update;
  if not found then raise exception 'Initial priority order was already set'; end if;
  perform pg_catalog.pg_advisory_xact_lock(41995731);
  if (select count(*) from public.loot_priority) < 2 then raise exception 'Add at least two guild members before setting priority'; end if;
  delete from public.loot_priority;
  insert into public.loot_priority (user_id, position)
  select user_id, row_number() over (order by random()) from public.loot_members;
  update public.loot_priority_settings set initial_shuffle_at = now(), initial_shuffle_by = auth.uid() where id = true;
end;
$$;
revoke all on function public.initialize_loot_priority() from public;
grant execute on function public.initialize_loot_priority() to authenticated;

create or replace function public.copy_loot_event_items()
returns trigger language plpgsql security definer set search_path = '' as $$
declare previous_event uuid;
begin
  select id into previous_event from public.loot_raids
  where lower(instance_name) = lower(new.instance_name) and content_type = new.content_type and id <> new.id
    and exists (select 1 from public.loot_items where raid_id = public.loot_raids.id)
  order by created_at desc limit 1;
  if previous_event is not null then
    insert into public.loot_items (raid_id, name, boss_name, wow_item_id, icon_url, source)
    select new.id, name, boss_name, wow_item_id, icon_url, source from public.loot_items where raid_id = previous_event;
  end if;
  return new;
end;
$$;
create trigger copy_loot_items_on_event after insert on public.loot_raids
for each row execute function public.copy_loot_event_items();

alter table public.loot_members enable row level security;
alter table public.loot_profiles enable row level security;
alter table public.loot_access_requests enable row level security;
alter table public.loot_raids enable row level security;
alter table public.loot_items enable row level security;
alter table public.loot_reservations enable row level security;
alter table public.loot_priority enable row level security;
alter table public.loot_priority_settings enable row level security;

create policy "Members can view membership" on public.loot_members for select to authenticated using (public.is_loot_member());
create policy "Members can view profiles" on public.loot_profiles for select to authenticated using (public.is_loot_member());
create policy "Members can create their profile" on public.loot_profiles for insert to authenticated with check (user_id = auth.uid());
create policy "Members can edit their profile" on public.loot_profiles for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "Officers can approve members" on public.loot_members for insert to authenticated with check (
  (public.is_loot_officer() and role = 'member') or public.is_loot_developer()
);
create policy "Officers can remove members" on public.loot_members for delete to authenticated using (
  user_id <> auth.uid() and (public.is_loot_developer() or (public.is_loot_officer() and role = 'member'))
);
create policy "Users can request access" on public.loot_access_requests for insert to authenticated with check (user_id = auth.uid());
create policy "Users and officers can view requests" on public.loot_access_requests for select to authenticated using (user_id = auth.uid() or public.is_loot_officer());
create policy "Officers can clear requests" on public.loot_access_requests for delete to authenticated using (public.is_loot_officer());
create policy "Members can view raids" on public.loot_raids for select to authenticated using (public.is_loot_member());
create policy "Officers can create raids" on public.loot_raids for insert to authenticated with check (
  public.is_loot_officer() and created_by = auth.uid() and status = 'upcoming'
);
create policy "Officers can edit raids" on public.loot_raids for update to authenticated using (public.is_loot_officer()) with check (public.is_loot_officer());
create policy "Members can view items" on public.loot_items for select to authenticated using (public.is_loot_member());
create policy "Developers can add items" on public.loot_items for insert to authenticated with check (
  public.is_loot_developer() and exists (select 1 from public.loot_raids where id = raid_id and status <> 'closed')
);
create policy "Developers can remove items" on public.loot_items for delete to authenticated using (
  public.is_loot_developer() and exists (select 1 from public.loot_raids where id = raid_id and status <> 'closed')
);
create policy "Members can view reserves" on public.loot_reservations for select to authenticated using (public.is_loot_member());
create policy "Members can reserve" on public.loot_reservations for insert to authenticated with check (public.is_loot_member() and user_id = auth.uid());
create policy "Members can cancel open reserves" on public.loot_reservations for delete to authenticated using (
  (public.is_loot_officer() or user_id = auth.uid())
  and exists (select 1 from public.loot_raids where id = raid_id and status = 'open')
);
create policy "Members can view priority" on public.loot_priority for select to authenticated using (public.is_loot_member());
create policy "Members can view priority setup" on public.loot_priority_settings for select to authenticated using (public.is_loot_member());

create index loot_items_raid_idx on public.loot_items (raid_id);
create index loot_reservations_raid_idx on public.loot_reservations (raid_id);
create index loot_reservations_user_idx on public.loot_reservations (raid_id, user_id);

alter publication supabase_realtime add table public.loot_raids;
alter publication supabase_realtime add table public.loot_items;
alter publication supabase_realtime add table public.loot_reservations;
alter publication supabase_realtime add table public.loot_priority;
alter publication supabase_realtime add table public.loot_priority_settings;
