-- Apply in staging after checking the schema and reconciling existing triggers.
begin;
alter table public.messages
  add column if not exists order_id uuid references public.orders(id) on delete set null,
  add column if not exists listing_id uuid references public.listings(id) on delete set null;
create index if not exists messages_order_idx on public.messages(order_id) where order_id is not null;

alter table public.orders
  add column if not exists checkout_key uuid,
  add column if not exists package_details text,
  add column if not exists delivery_note text,
  add column if not exists proof_path text,
  add column if not exists cancellation_reason text,
  add column if not exists reserved_type text;
create unique index if not exists orders_checkout_once on public.orders(buyer_id, checkout_key);
create unique index if not exists wallet_user_once on public.wallets(user_id);

-- Auth provisioning and Persona must use a trusted backend. Profile editors may
-- change presentation fields only, even if a permissive policy already exists.
revoke insert,update,delete,truncate on public.profiles, public.seller_verifications
  from public,anon,authenticated;
do $$
declare col record;
begin
  for col in select table_name,column_name from information_schema.columns
      where table_schema='public' and table_name in ('profiles','seller_verifications') loop
    execute format('revoke insert (%I),update (%I) on public.%I from public,anon,authenticated',
      col.column_name,col.column_name,col.table_name);
    if col.table_name='profiles' and col.column_name in ('username','avatar_url','bio','delivery_time','vacation_mode') then
      execute format('grant update (%I) on public.profiles to authenticated',col.column_name);
    end if;
  end loop;
end $$;

-- Existing RLS rules read profiles.role, which is private. Replace only the
-- exact legacy admin predicate, leaving the ownership checks and roles intact.
create function public.marketplace_is_admin() returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.profiles where id=auth.uid() and role='admin' and banned is not true)
$$;
revoke all on function public.marketplace_is_admin() from public;
grant execute on function public.marketplace_is_admin() to anon,authenticated;
do $$
declare
  pol record;
  fragment text;
  check_fragment text;
  admin_pattern constant text := $regex$EXISTS\s*\(\s*SELECT\s+1\s+FROM\s+(public\.)?profiles\s+WHERE\s+\(\(profiles\.id = auth\.uid\(\)\) AND \(profiles\.role = 'admin'::text\)\)\)$regex$;
begin
  for pol in select * from pg_catalog.pg_policies where schemaname='public'
    and tablename in ('orders','transactions','disputes','listings','listing_images','seller_verifications','reports')
    and (qual like '%profiles.role%' or with_check like '%profiles.role%') loop
    fragment:=regexp_replace(pol.qual,admin_pattern,'public.marketplace_is_admin()','g');
    check_fragment:=regexp_replace(pol.with_check,admin_pattern,'public.marketplace_is_admin()','g');
    if fragment is distinct from pol.qual or check_fragment is distinct from pol.with_check then
      execute format('alter policy %I on public.%I',pol.policyname,pol.tablename) ||
        case when fragment is null then '' else ' using ('||fragment||')' end ||
        case when check_fragment is null then '' else ' with check ('||check_fragment||')' end;
    end if;
  end loop;
end $$;

-- Make the ledger available to the wallet owner from the first rollout step.
alter table public.wallet_transactions enable row level security;
grant select on public.wallet_transactions to authenticated;
create policy read_own_wallet_log on public.wallet_transactions for select to authenticated
  using(exists(select 1 from public.wallets w where w.id=wallet_id and w.user_id=auth.uid()));

-- The browser reads through existing RLS policies. Only these functions move funds.
revoke insert, update, delete, truncate on public.orders, public.wallets,
  public.wallet_transactions, public.escrow_transactions, public.disputes, public.transactions
  from public, anon, authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('order-proof','order-proof',false,5242880,array['image/jpeg','image/png','image/webp'])
on conflict(id) do nothing;

create policy order_proof_upload on storage.objects for insert to authenticated
with check (bucket_id='order-proof' and exists (
  select 1 from public.orders o where o.seller_id=auth.uid() and o.status='accepted'
  and split_part(name,'/',1)=o.id::text));
create policy order_proof_read on storage.objects for select to authenticated
using (bucket_id='order-proof' and exists (
  select 1 from public.orders o where auth.uid() in (o.seller_id,o.buyer_id)
  and o.proof_path=name));

create or replace function public.place_wallet_order(
  p_listing uuid, p_package integer, p_label text, p_price numeric, p_key uuid
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  product public.listings%rowtype;
  kind text;
  option_data jsonb;
  price_usd numeric;
  wallet_id_value uuid;
  result_id uuid;
begin
  if actor is null or p_key is null or not exists (
    select 1 from public.profiles where id=actor and banned is not true
  ) then raise exception 'Account unavailable'; end if;

  -- Serialize retries before checking the inventory or debiting the wallet.
  perform pg_advisory_xact_lock(hashtextextended(actor::text || p_key::text, 0));
  select id into result_id from public.orders where buyer_id=actor and checkout_key=p_key;
  if found then return result_id; end if;

  select * into product from public.listings where id=p_listing
    and status='active' and approval_status='approved' for update;
  if not found or product.seller_id=actor or not exists (
    select 1 from public.profiles where id=product.seller_id and banned is not true
      and (role='admin' or (role='seller' and verified_seller and kyc_verified and kyc_provider='persona'))
  ) then raise exception 'Offer unavailable'; end if;
  select type into kind from public.listing_categories where id=product.category_id;
  if kind is null or kind not in ('account','items','topup','currency','boosting') then
    raise exception 'Offer unavailable';
  end if;
  price_usd := product.price;
  if kind in ('topup','currency') and jsonb_array_length(to_jsonb(product.amount_options)) > 0 then
    if p_package is null or p_package < 0 then raise exception 'Package changed'; end if;
    option_data := to_jsonb(product.amount_options) -> p_package;
    if option_data is null or p_label is null or option_data->>'amount' is distinct from p_label then
      raise exception 'Package changed';
    end if;
    price_usd := (option_data->>'price')::numeric;
  elsif p_label is not null then
    raise exception 'Package changed';
  end if;
  if price_usd is null or price_usd <= 0 or price_usd >= 'Infinity'::numeric
     or round(price_usd,2) <> price_usd or price_usd is distinct from p_price then
    raise exception 'Price changed';
  end if;
  if not exists(select 1 from public.wallets where user_id=product.seller_id and balance is not null) then
    raise exception 'Seller wallet unavailable';
  end if;
  update public.wallets set balance=balance-price_usd, updated_at=now()
    where user_id=actor and balance>=price_usd returning id into wallet_id_value;
  if not found then raise exception 'Insufficient wallet balance'; end if;

  if kind='account' then
    if exists(select 1 from public.orders where listing_id=p_listing and status<>'cancelled') then
      raise exception 'Offer unavailable';
    end if;
    update public.listings set status='sold' where id=p_listing;
  elsif kind='items' then
    if coalesce(product.quantity,0)<1 then raise exception 'Out of stock'; end if;
    update public.listings set quantity=quantity-1 where id=p_listing;
    if product.quantity=1 then update public.listings set status='sold' where id=p_listing; end if;
  end if;

  insert into public.orders(buyer_id,seller_id,listing_id,amount,currency,status,escrow_status,
    payment_method,payment_date,checkout_key,package_details,reserved_type)
    values(actor,product.seller_id,p_listing,price_usd,'USD','pending','held','wallet',now(),
      p_key,option_data->>'amount',kind) returning id into result_id;
  insert into public.wallet_transactions(wallet_id,amount,type,status,reference)
    values(wallet_id_value,-price_usd,'purchase','completed',result_id::text);
  insert into public.escrow_transactions(order_id,action,performed_by,details)
    values(result_id,'payment_held',actor,'Wallet debited in USD');
  insert into public.notifications(user_id,title,message,type,link,read)
    values(product.seller_id,'New order',product.title,'order','/seller-dashboard/orders',false);
  insert into public.messages(sender_id,receiver_id,order_id,listing_id,content,read)
    values(actor,product.seller_id,result_id,p_listing,'Order #' || left(result_id::text,8) || ' placed for ' || product.title,false);
  return result_id;
end $$;

create or replace function public.transition_wallet_order(
  p_order uuid, p_action text, p_note text default '', p_proof text default null,
  p_reason text default ''
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  trade public.orders%rowtype;
  wallet_id_value uuid;
  recipient uuid;
  title_value text;
begin
  select * into trade from public.orders where id=p_order for update;
  if not found or actor is null or actor not in (trade.buyer_id,trade.seller_id)
    or not exists(select 1 from public.profiles where id=actor and banned is not true)
  then raise exception 'Order unavailable'; end if;
  if trade.checkout_key is null or trade.escrow_status is distinct from 'held' then
    raise exception 'Order requires review';
  end if;
  recipient := case when actor=trade.buyer_id then trade.seller_id else trade.buyer_id end;
  if p_action='accept' and actor=trade.seller_id and trade.status='pending' then
    update public.orders set status='accepted',updated_at=now() where id=p_order;
    title_value := 'Order accepted';
  elsif p_action='deliver' and actor=trade.seller_id and trade.status='accepted' then
    if split_part(p_proof,'/',1) is distinct from p_order::text or not exists(
      select 1 from storage.objects where bucket_id='order-proof' and name=p_proof
    ) then raise exception 'Proof required'; end if;
    update public.orders set status='delivered',delivery_note=left(p_note,4000),
      proof_path=p_proof,updated_at=now() where id=p_order;
    title_value := 'Delivery ready for review';
  elsif p_action='confirm' and actor=trade.buyer_id and trade.status='delivered' then
    update public.wallets set balance=balance+trade.amount,updated_at=now()
      where user_id=trade.seller_id and balance is not null returning id into wallet_id_value;
    if not found then raise exception 'Seller wallet unavailable'; end if;
    insert into public.wallet_transactions(wallet_id,amount,type,status,reference)
      values(wallet_id_value,trade.amount,'sale','completed',p_order::text);
    insert into public.transactions(seller_id,amount,type,status,description)
      values(trade.seller_id,trade.amount,'sale','completed','Order #' || left(p_order::text,8));
    insert into public.escrow_transactions(order_id,action,performed_by,details)
      values(p_order,'escrow_released',actor,'Buyer confirmed delivery');
    update public.orders set status='completed',escrow_status='released',
      escrow_released_at=now(),updated_at=now() where id=p_order;
    update public.profiles set completed_orders=coalesce(completed_orders,0)+1,
      total_sales=coalesce(total_sales,0)+1 where id=trade.seller_id;
    title_value := 'Payment released';
  elsif p_action='cancel' and trade.status='pending' and length(trim(p_reason))>0 then
    update public.wallets set balance=balance+trade.amount,updated_at=now()
      where user_id=trade.buyer_id and balance is not null returning id into wallet_id_value;
    if not found then raise exception 'Buyer wallet unavailable'; end if;
    insert into public.wallet_transactions(wallet_id,amount,type,status,reference)
      values(wallet_id_value,trade.amount,'refund','completed',p_order::text);
    insert into public.escrow_transactions(order_id,action,performed_by,details)
      values(p_order,'refunded',actor,left(p_reason,500));
    update public.orders set status='cancelled',escrow_status='refunded',
      cancellation_reason=left(p_reason,500),updated_at=now() where id=p_order;
    if trade.reserved_type='items' then
      update public.listings set quantity=quantity+1 where id=trade.listing_id;
    end if;
    if trade.reserved_type in ('account','items') then
      update public.listings set status='active' where id=trade.listing_id and status='sold';
    end if;
    title_value := 'Order cancelled and buyer refunded';
  elsif p_action='dispute' and actor=trade.buyer_id and trade.status in ('accepted','delivered')
      and length(trim(p_reason))>0 then
    insert into public.disputes(order_id,buyer_id,seller_id,reason,description,status)
      values(p_order,actor,trade.seller_id,left(p_reason,500),left(p_note,4000),'open');
    update public.orders set status='disputed',updated_at=now() where id=p_order;
    title_value := 'Dispute opened';
  else raise exception 'Order state changed'; end if;

  insert into public.notifications(user_id,title,message,type,link,read)
    values(recipient,title_value,'Order #' || left(p_order::text,8),'order',
      case when recipient=trade.seller_id then '/seller-dashboard/orders' else '/dashboard/orders' end,false);
  return p_order;
end $$;

-- A request is a queue entry only. Settlement still requires operator review.
create or replace function public.request_wallet_withdrawal(p_amount numeric,p_method text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  funds numeric;
begin
  if p_method is null or p_method not in ('paypal','bank','crypto','skrill')
    or p_amount is null or p_amount<10 or p_amount>='Infinity'::numeric or p_amount<>round(p_amount,2)
    or not exists(select 1 from public.profiles where id=actor and banned is not true and
      (role='admin' or (role='seller' and verified_seller and kyc_verified and kyc_provider='persona')))
  then raise exception 'Invalid withdrawal request'; end if;
  select balance into funds from public.wallets where user_id=actor for update;
  if funds is null or funds<p_amount then raise exception 'Insufficient wallet balance'; end if;
  if exists(select 1 from public.transactions where seller_id=actor and type='withdrawal' and status='pending')
    then raise exception 'Withdrawal already pending'; end if;
  insert into public.transactions(seller_id,amount,type,status,description)
    values(actor,-p_amount,'withdrawal','pending','Withdrawal request via ' || p_method);
  return true;
end $$;

revoke all on function public.request_wallet_withdrawal(numeric,text) from public,anon;
grant execute on function public.request_wallet_withdrawal(numeric,text) to authenticated;
revoke all on function public.place_wallet_order(uuid,integer,text,numeric,uuid),
  public.transition_wallet_order(uuid,text,text,text,text) from public,anon;
grant execute on function public.place_wallet_order(uuid,integer,text,numeric,uuid),
  public.transition_wallet_order(uuid,text,text,text,text) to authenticated;
commit;
