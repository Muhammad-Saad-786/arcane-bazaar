-- Install with the updated client. No marketplace rows are changed.
begin;
alter table public.profiles add column if not exists vacation_mode boolean default false,
  add column if not exists delivery_time text default '30';

-- Existing public profile and listing policies are broad. Revoke table-level
-- and explicit column reads and allow only fields used for public display.
revoke select on public.profiles,public.listings from public,anon,authenticated;
do $$
declare col record;
begin
  for col in select table_name,column_name from information_schema.columns
    where table_schema='public' and table_name in ('profiles','listings') loop
    execute format('revoke select (%I) on public.%I from public,anon,authenticated',
      col.column_name,col.table_name);
    if (col.table_name='profiles' and col.column_name in
        ('id','username','avatar_url','created_at','verified_seller','rating','total_sales'))
      or (col.table_name='listings' and col.column_name=any(string_to_array(
        'id,seller_id,game_id,category_id,title,description,price,currency,rank,level,server,hero_count,skin_count,collector_count,legend_count,status,approval_status,is_featured,views,sales,delivery_type,created_at,updated_at,featured_until,instant_delivery,delivery_time,amount_options,service_type,target_rank,item_name,quantity,delivery_method,region,platform',','))) then
      execute format('grant select (%I) on public.%I to anon,authenticated',col.column_name,col.table_name);
    end if;
  end loop;
end $$;

-- No user ID parameter. Only the signed-in user can retrieve their own settings.
create function public.my_marketplace_profile() returns jsonb
language sql stable security definer set search_path='' as $$
  select (select jsonb_object_agg(key,value) from jsonb_each(to_jsonb(p))
    where key in ('id','username','email','role','avatar_url','bio','created_at','verified_seller',
      'kyc_verified','kyc_provider','loyalty_points','loyalty_tier','trust_score','total_sales',
      'completed_orders','rating','banned','delivery_time','vacation_mode','paypal_email',
      'binance_usdt','bank_name','bank_account','skrill_email'))
  from public.profiles p where p.id=auth.uid()
    and exists(select 1 from auth.sessions s where s.user_id=p.id and s.id::text=auth.jwt()->>'session_id'
      and (s.not_after is null or s.not_after>now()))
    and (auth.jwt()->>'aal'='aal2' or (auth.jwt()->>'aal'='aal1' and not exists(
      select 1 from auth.mfa_factors where user_id=p.id and status='verified')))
$$;
create function public.marketplace_account_active() returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.profiles where id=auth.uid() and banned is not true)
$$;
create function public.marketplace_can_publish() returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.profiles where id=auth.uid() and banned is not true
    and (role='admin' or (role='seller' and verified_seller and kyc_verified and kyc_provider='persona')))
$$;
revoke all on function public.my_marketplace_profile(),public.marketplace_account_active(),
  public.marketplace_can_publish() from public,anon;
grant execute on function public.my_marketplace_profile(),public.marketplace_account_active(),
  public.marketplace_can_publish() to authenticated;
commit;
