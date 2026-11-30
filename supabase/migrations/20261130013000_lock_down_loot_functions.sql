-- Supabase grants EXECUTE to API roles by default, including on newly created functions.
-- Revoke those defaults before granting only the RPCs used by signed-in members.
revoke execute on function public.add_member_to_loot_priority() from public, anon, authenticated;
revoke execute on function public.check_loot_reservation() from public, anon, authenticated;
revoke execute on function public.copy_loot_event_items() from public, anon, authenticated;
revoke execute on function public.validate_loot_event_status() from public, anon, authenticated;
revoke execute on function public.prevent_fulfilled_reserve_delete() from public, anon, authenticated;

revoke execute on function public.is_loot_member() from public, anon, authenticated;
revoke execute on function public.is_loot_officer() from public, anon, authenticated;
revoke execute on function public.is_loot_developer() from public, anon, authenticated;
revoke execute on function public.is_loot_owner() from public, anon, authenticated;
revoke execute on function public.award_reserved_loot(uuid) from public, anon, authenticated;
revoke execute on function public.initialize_loot_priority() from public, anon, authenticated;

grant execute on function public.is_loot_member() to authenticated;
grant execute on function public.is_loot_officer() to authenticated;
grant execute on function public.is_loot_developer() to authenticated;
grant execute on function public.is_loot_owner() to authenticated;
grant execute on function public.award_reserved_loot(uuid) to authenticated;
grant execute on function public.initialize_loot_priority() to authenticated;
