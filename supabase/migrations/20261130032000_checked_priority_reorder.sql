-- Do not let a stale owner edit undo a loot award or a newly joined member.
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
end;
$$;
revoke execute on function public.set_loot_priority_order_checked(uuid[], uuid[]) from public, anon, authenticated;
grant execute on function public.set_loot_priority_order_checked(uuid[], uuid[]) to authenticated;
revoke execute on function public.set_loot_priority_order(uuid[]) from authenticated;
