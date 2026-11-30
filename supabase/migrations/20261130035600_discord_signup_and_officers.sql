-- Discord OAuth identifies the account. Guild server membership is no longer required.
create or replace function public.join_loot_roster()
returns void language plpgsql security definer set search_path = '' as $$
declare identity_row record;
declare display_value text;
declare officer_account boolean;
begin
  if (select auth.uid()) is null then raise exception 'Discord sign-in required'; end if;
  select provider_id, identity_data into identity_row
  from auth.identities
  where user_id = (select auth.uid()) and provider = 'discord'
  order by created_at limit 1;
  if not found then raise exception 'Discord sign-in required'; end if;
  display_value := pg_catalog.left(coalesce(
    nullif(pg_catalog.btrim(identity_row.identity_data->>'name'), ''),
    nullif(pg_catalog.btrim(identity_row.identity_data->>'full_name'), ''),
    'Discord member'), 80);
  if pg_catalog.char_length(display_value) < 2 then display_value := 'Discord member'; end if;
  officer_account := identity_row.provider_id = any(array[
    '1045943859999408158',
    '110831155334373376',
    '110830846839132160',
    '127950139204698112',
    '110836831091712000'
  ]);
  insert into public.loot_members (user_id, display_name, role)
  values ((select auth.uid()), display_value, case when officer_account then 'officer' else 'member' end)
  on conflict (user_id) do update
    set display_name = excluded.display_name,
        role = case when officer_account then 'officer' else public.loot_members.role end;
end;
$$;
revoke execute on function public.join_loot_roster() from public, anon, authenticated;
grant execute on function public.join_loot_roster() to authenticated;

create or replace function public.is_loot_owner()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_loot_officer() and exists (
    select 1 from auth.identities
    where user_id = (select auth.uid()) and provider = 'discord'
      and provider_id = any(array[
        '110915760951459840',
        '1045943859999408158',
        '110831155334373376',
        '110830846839132160',
        '127950139204698112',
        '110836831091712000'
      ])
  );
$$;
revoke execute on function public.is_loot_owner() from public, anon, authenticated;
grant execute on function public.is_loot_owner() to authenticated;

-- Give existing linked accounts access without waiting for another sign-in.
insert into public.loot_members (user_id, display_name, role)
select i.user_id,
  case when pg_catalog.char_length(pg_catalog.left(coalesce(
    nullif(pg_catalog.btrim(i.identity_data->>'name'), ''),
    'Discord member'), 80)) >= 2
  then pg_catalog.left(coalesce(
    nullif(pg_catalog.btrim(i.identity_data->>'name'), ''),
    'Discord member'), 80) else 'Discord member' end,
  'officer'
from auth.identities i
where i.provider = 'discord' and i.provider_id = any(array[
  '1045943859999408158',
  '110831155334373376',
  '110830846839132160',
  '127950139204698112',
  '110836831091712000'
])
on conflict (user_id) do update set role = 'officer';

