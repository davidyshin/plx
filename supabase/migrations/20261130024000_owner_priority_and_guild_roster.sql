-- Guild membership is verified by the server-side Discord check. Officers
-- cannot manually admit accounts that have not passed it.
drop policy if exists "Officers can approve members" on public.loot_members;
drop policy if exists "Officers can remove members" on public.loot_members;
drop policy if exists "Users can request access" on public.loot_access_requests;
drop policy if exists "Users and officers can view requests" on public.loot_access_requests;
drop policy if exists "Officers can clear requests" on public.loot_access_requests;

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
  delete from public.loot_priority;
  insert into public.loot_priority (user_id, position)
    select user_id, ordinal::integer
    from pg_catalog.unnest(ordered_user_ids) with ordinality as ranked(user_id, ordinal);
end;
$$;
revoke execute on function public.set_loot_priority_order(uuid[]) from public, anon, authenticated;
grant execute on function public.set_loot_priority_order(uuid[]) to authenticated;
