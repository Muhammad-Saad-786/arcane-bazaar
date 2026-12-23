-- Preserve the published-only SELECT policy. The legacy ALL policy tried
-- to read profiles.role with the reader's privileges, even on public reads.
begin;
set local lock_timeout='5s';
do $$
begin
 if to_regclass('public.articles') is not null then
   if not exists(select 1 from pg_catalog.pg_policies where schemaname='public' and tablename='articles'
     and policyname='Admins can manage articles' and cmd='ALL' and with_check is null
     and (qual like '%profiles.role = ''admin''::text%' or qual like '%marketplace_is_admin()%'))
   then raise exception 'Review current article policies before upgrading'; end if;
   alter policy "Admins can manage articles" on public.articles
     to authenticated using (public.marketplace_is_admin() and public.arcane_session_valid());
 end if;
end $$;
commit;
