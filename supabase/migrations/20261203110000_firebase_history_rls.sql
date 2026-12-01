do $$
declare
  app_records_policy record;
begin
  for app_records_policy in
    select policyname
    from pg_policies
    where schemaname = 'public'
      and tablename = 'app_records'
      and 'authenticated'::name = any(roles)
      and not ('anon'::name = any(roles))
  loop
    execute format(
      'alter policy %I on public.app_records to anon, authenticated',
      app_records_policy.policyname
    );
  end loop;
end;
$$;

alter policy profiles_select on public.profiles to anon, authenticated;
alter policy profiles_update on public.profiles to anon, authenticated;

grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on table public.app_records to anon, authenticated;
grant select, update on table public.profiles to anon, authenticated;
grant execute on function public.current_user_id() to anon, authenticated;
grant execute on function public.is_active_admin() to anon, authenticated;
grant execute on function public.has_app_permission(text) to anon, authenticated;
grant execute on function public.list_history_actors(text[]) to anon, authenticated;
