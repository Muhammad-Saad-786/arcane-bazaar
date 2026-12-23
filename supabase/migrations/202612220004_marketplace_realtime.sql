-- Keep the existing publication, grants and replica identity intact.
begin;
set local lock_timeout = '5s';
do $$
declare
  target text;
begin
  if not exists(select 1 from pg_catalog.pg_publication where pubname='supabase_realtime' and pubinsert and pubupdate)
    then raise exception 'Realtime publication needs INSERT and UPDATE'; end if;
  foreach target in array array['orders','messages','notifications'] loop
    if not exists (
      select 1 from pg_catalog.pg_class c where c.oid=to_regclass('public.'||target)
        and c.relrowsecurity and c.relreplident='d'
        and exists (select 1 from pg_catalog.pg_index where indrelid=c.oid and indisprimary)
        and not has_table_privilege('anon',c.oid,'select')
        and has_table_privilege('authenticated',c.oid,'select')
        and exists (select 1 from pg_catalog.pg_policy where polrelid=c.oid
          and not polpermissive and polname='verified_session')
        and exists (select 1 from pg_catalog.pg_policy where polrelid=c.oid
          and not polpermissive and polname=case target when 'orders' then 'safety_order_read'
            when 'messages' then 'safety_chat_read' else 'own_alerts' end)
    ) then raise exception 'Review permissions, key and session policies for %',target; end if;
    if not exists (select 1 from pg_catalog.pg_publication_tables
         where pubname='supabase_realtime' and schemaname='public' and tablename=target) then
      execute format('alter publication supabase_realtime add table public.%I',target);
    end if;
  end loop;
end $$;
commit;
