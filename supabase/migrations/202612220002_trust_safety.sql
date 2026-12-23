-- Run after 202612220001_wallet_orders.sql on a staging copy first.
begin;
create schema arcane_safety;
revoke all on schema arcane_safety from public, anon, authenticated;

alter table public.profiles enable row level security;
create policy safety_profile_owner on public.profiles as restrictive for update to authenticated
  using (id=auth.uid() and banned is not true) with check (id=auth.uid() and banned is not true);
alter table public.seller_verifications enable row level security;
create policy safety_kyc_owner on public.seller_verifications as restrictive for select
  to public using (seller_id=auth.uid());

-- Only a verified seller may publish. New offers from eligible sellers go live
-- immediately. A seller cannot alter a review hold, owner, ID or sold inventory.
create function arcane_safety.guard_listing() returns trigger language plpgsql
set search_path='' as $$
begin
  if current_user in ('authenticated','anon') then
    if tg_op='DELETE' then
      if auth.uid() is null or old.seller_id is distinct from auth.uid()
        or old.status='sold' or old.approval_status is distinct from 'approved'
        then raise exception 'Listing protected'; end if;
      return old;
    end if;
    if auth.uid() is null or new.seller_id is distinct from auth.uid() or not public.marketplace_can_publish() then raise exception 'Seller verification required'; end if;
    if tg_op='INSERT' then
      new.approval_status := 'approved';
      new.views := 0;
    elsif new.id is distinct from old.id or new.seller_id is distinct from old.seller_id
      or new.approval_status is distinct from old.approval_status or old.status='sold'
      or new.views is distinct from old.views then
      raise exception 'Listing protected';
    end if;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
create trigger guard_listing before insert or update or delete on public.listings
  for each row execute function arcane_safety.guard_listing();

-- Count only the first saved visit, never edits of a recent-history row.
-- AFTER INSERT also avoids side effects on an upsert's conflict path.
create function arcane_safety.count_listing_visit() returns trigger language plpgsql
security definer set search_path='' as $$
begin
  if auth.uid()=new.user_id then
    update public.listings set views=coalesce(views,0)+1 where id=new.listing_id
      and seller_id<>new.user_id and approval_status='approved' and status='active';
  end if;
  return new;
end $$;
create trigger count_listing_visit after insert on public.recently_viewed
  for each row execute function arcane_safety.count_listing_visit();
alter table public.recently_viewed enable row level security;
create policy own_recent_update on public.recently_viewed for update to authenticated
  using(user_id=auth.uid()) with check(user_id=auth.uid());
create policy safety_recent_owner on public.recently_viewed as restrictive for all to public
  using (user_id=auth.uid()) with check (user_id=auth.uid());
alter table public.orders enable row level security;
create policy safety_order_read on public.orders as restrictive for select to public
  using (auth.uid() in (buyer_id,seller_id));
alter table public.listings enable row level security;
create policy safety_listing_visibility on public.listings as restrictive for select to public
  using (approval_status='approved' or seller_id=auth.uid());

-- Restrictive policies intersect with existing participant policies.
alter table public.messages enable row level security;
create policy safety_chat_read on public.messages as restrictive for select to public
  using (auth.uid() in (sender_id,receiver_id));
create policy safety_chat_send on public.messages as restrictive for insert to public
  with check (sender_id=auth.uid() and receiver_id<>auth.uid() and public.marketplace_account_active()
    and (order_id is null or exists(select 1 from public.orders o where o.id=messages.order_id
      and (messages.listing_id is null or messages.listing_id=o.listing_id)
      and ((o.buyer_id=auth.uid() and o.seller_id=messages.receiver_id)
        or (o.seller_id=auth.uid() and o.buyer_id=messages.receiver_id)))));
create policy own_chat_receipts on public.messages for update to authenticated
  using(receiver_id=auth.uid()) with check(receiver_id=auth.uid());
create policy safety_chat_receipt on public.messages as restrictive for update to public
  using (receiver_id=auth.uid()) with check (receiver_id=auth.uid());
-- Existing explicit column grants must not override the table-level revocations.
do $$
declare col record;
begin
  for col in select table_name,column_name from information_schema.columns
      where table_schema='public' and table_name in ('orders','wallets','wallet_transactions',
      'escrow_transactions','transactions','disputes','messages') loop
    execute format('revoke update (%I) on public.%I from public,anon,authenticated',
      col.column_name,col.table_name);
    if col.table_name<>'messages' then
      execute format('revoke insert (%I) on public.%I from public,anon,authenticated',
        col.column_name,col.table_name);
    end if;
  end loop;
end $$;
revoke update,delete,truncate on public.messages from public,anon,authenticated;
grant update(read) on public.messages to authenticated;
alter table public.disputes enable row level security;
create policy safety_disputes_private on public.disputes as restrictive for select to public
  using (auth.uid() in (buyer_id,seller_id));

create table arcane_safety.reports (
  id uuid primary key default gen_random_uuid(),
  reporter uuid not null, subject uuid not null, kind text not null,
  target text not null, label text not null, snapshot text,
  reason text not null, details text not null, created_at timestamptz not null default now(),
  state text not null default 'open' check(state in ('open','held','reviewed','dismissed','restored')),
  reviewer uuid, decision text, reviewed_at timestamptz,
  restored_by uuid, restore_note text, restored_at timestamptz
);
create unique index reports_open on arcane_safety.reports(reporter,kind,target) where state='open';
create index reports_by_time on arcane_safety.reports(reporter,created_at desc);
create index reports_queue on arcane_safety.reports(state,created_at);

create function public.report_safety_issue(p_kind text,p_target text,p_reason text,p_details text)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  subject_id uuid;
  caption text;
  evidence text;
  receipt uuid;
begin
  if not exists(select 1 from public.profiles where id=actor and banned is not true)
    then raise exception 'Account unavailable'; end if;
  if p_reason is null or p_reason not in ('payment','phishing','misleading','abuse','other')
    or p_details is null or length(btrim(p_details)) not between 10 and 1500
    or p_details !~ '[^[:space:]]' or length(p_target)>64
    then raise exception 'Invalid report'; end if;
  if p_kind='listing' then
    select seller_id,title,left(description,3000) into subject_id,caption,evidence
      from public.listings where id=p_target::uuid and status='active' and approval_status='approved';
    p_target := (p_target::uuid)::text;
  elsif p_kind='seller' then
    select id,username into subject_id,caption from public.profiles
      where id=p_target::uuid and role in ('seller','admin');
    p_target := (p_target::uuid)::text;
  elsif p_kind='message' then
    select m.sender_id,p.username,left(m.content,4000) into subject_id,caption,evidence
      from public.messages m join public.profiles p on p.id=m.sender_id
      where m.receiver_id=actor and m.id::text=p_target;
  end if;
  if subject_id is null or actor=subject_id then raise exception 'Report unavailable'; end if;
  perform pg_advisory_xact_lock(hashtextextended('report:'||actor::text,0));
  select id into receipt from arcane_safety.reports
    where reporter=actor and kind=p_kind and target=p_target and state='open';
  if found then raise exception 'Already reported'; end if;
  if (select count(*) from arcane_safety.reports where reporter=actor
       and created_at>now()-interval '1 hour')>=10 then raise exception 'Report limit'; end if;
  insert into arcane_safety.reports(reporter,subject,kind,target,label,snapshot,reason,details)
    values(actor,subject_id,p_kind,p_target,coalesce(caption,p_kind),evidence,p_reason,btrim(p_details))
    returning id into receipt;
  return receipt;
end $$;

create function public.my_safety_reports() returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(to_jsonb(r) order by created_at desc),'[]'::jsonb)
  from (select id,kind,label,reason,created_at,state='open' as pending
    from arcane_safety.reports where reporter=auth.uid() order by created_at desc limit 30) r
$$;

create function arcane_safety.is_reviewer() returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.profiles where id=auth.uid() and role='admin' and banned is not true)
$$;

create function public.review_safety_report(p_id uuid,p_action text,p_note text)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  r arcane_safety.reports%rowtype;
begin
  if not arcane_safety.is_reviewer() then raise exception 'Review unavailable'; end if;
  if p_note is null or length(btrim(p_note)) not between 10 and 1000 or p_note !~ '[^[:space:]]'
    then raise exception 'Decision required'; end if;
  select * into r from arcane_safety.reports where id=p_id for update;
  if not found or auth.uid() in (r.subject,r.reporter) then raise exception 'Review unavailable'; end if;
  if r.state='held' and p_action='restored' then
    update public.listings set approval_status='approved'
      where id=r.target::uuid and seller_id=r.subject and approval_status='pending';
    if not found then raise exception 'Listing changed'; end if;
    update arcane_safety.reports set state=p_action,restored_by=auth.uid(),
      restore_note=btrim(p_note),restored_at=now() where id=p_id;
  elsif r.state='open' and p_action in ('dismissed','reviewed','held') then
    if p_action='held' then
      if r.kind<>'listing' then raise exception 'Listing changed'; end if;
      update public.listings set approval_status='pending'
        where id=r.target::uuid and seller_id=r.subject and approval_status='approved';
      if not found then raise exception 'Listing changed'; end if;
    end if;
    update arcane_safety.reports set state=p_action,reviewer=auth.uid(),
      decision=btrim(p_note),reviewed_at=now() where id=p_id;
  else raise exception 'Case changed'; end if;
  return true;
end $$;

-- Statements are visible to the two parties and independent staff only.
create table arcane_safety.statements (
  id bigint generated always as identity primary key, order_id uuid not null,
  author uuid not null, body text not null, created_at timestamptz not null default now()
);
create index statements_by_order on arcane_safety.statements(order_id,id);
alter table public.disputes add column safety_outcome text, add column safety_note text,
  add column safety_reviewer uuid, add column safety_closed_at timestamptz;
alter table public.orders add column dispute_outcome text, add column dispute_summary text;

create function public.wallet_dispute_details(p_order uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('reason',d.reason,'description',d.description,
    'outcome',d.safety_outcome,'summary',d.safety_note,'statements',coalesce((
      select jsonb_agg(jsonb_build_object('side',case when s.author=o.buyer_id then 'Buyer' else 'Seller' end,
        'body',s.body,'created_at',s.created_at) order by s.id)
      from arcane_safety.statements s where s.order_id=o.id
    ),'[]'::jsonb))
  from public.orders o join public.disputes d on d.order_id=o.id
    and d.seller_id=o.seller_id and d.buyer_id=o.buyer_id
  where o.id=p_order and o.checkout_key is not null and
    (auth.uid() in (o.buyer_id,o.seller_id) or arcane_safety.is_reviewer())
$$;

create function public.add_dispute_statement(p_order uuid,p_body text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if p_body is null or length(btrim(p_body)) not between 10 and 1500 or p_body !~ '[^[:space:]]'
    then raise exception 'Invalid statement'; end if;
  perform 1 from public.orders where id=p_order and status='disputed' and escrow_status='held'
    and checkout_key is not null and auth.uid() in (buyer_id,seller_id)
    and exists(select 1 from public.profiles where id=auth.uid() and banned is not true)
    and exists(select 1 from public.disputes where order_id=p_order and status='open') for update;
  if not found then raise exception 'Case changed'; end if;
  if (select count(*) from arcane_safety.statements where order_id=p_order and author=auth.uid())>=5
    then raise exception 'Statement limit'; end if;
  insert into arcane_safety.statements(order_id,author,body) values(p_order,auth.uid(),btrim(p_body));
  return true;
end $$;

create function public.can_review_proof(p_name text) returns boolean
language sql stable security definer set search_path='' as $$
  select arcane_safety.is_reviewer() and exists (
    select 1 from public.orders where proof_path=p_name and status='disputed' and escrow_status='held'
      and checkout_key is not null and auth.uid() not in (buyer_id,seller_id))
$$;
create policy safety_review_proof on storage.objects for select to authenticated
  using (bucket_id='order-proof' and public.can_review_proof(name));

create function public.safety_queue(p_view text,p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not arcane_safety.is_reviewer() then raise exception 'Review unavailable'; end if;
  if p_view in ('reports','holds') then
    return (select coalesce(jsonb_agg(to_jsonb(r) order by created_at,id),'[]'::jsonb)
      from (select id,kind,target,subject,label,snapshot,reason,details,created_at,decision
        from arcane_safety.reports where state=case when p_view='holds' then 'held' else 'open' end
        and auth.uid() not in (subject,reporter)
        order by created_at,id limit 11 offset greatest(p_offset,0)) r);
  elsif p_view='disputes' then
    return (select coalesce(jsonb_agg(to_jsonb(t) order by created_at,id),'[]'::jsonb)
      from (select o.id,o.payment_date as created_at,l.title as label,o.amount,o.package_details,
        o.delivery_note,o.proof_path,public.wallet_dispute_details(o.id) as dispute
        from public.orders o left join public.listings l on l.id=o.listing_id
        where o.checkout_key is not null and o.status='disputed' and o.escrow_status='held'
          and auth.uid() not in (o.seller_id,o.buyer_id)
          and exists(select 1 from public.disputes where order_id=o.id and status='open')
        order by o.payment_date,o.id limit 11 offset greatest(p_offset,0)) t);
  else raise exception 'Unknown queue'; end if;
end $$;

-- Lock the same order as transition_wallet_order. A dispute refund does not
-- relist delivered digital goods. Review stock separately before reselling.
create function public.resolve_wallet_dispute(p_order uuid,p_action text,p_note text,p_seen int)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  trade public.orders%rowtype;
  recipient uuid;
  destination uuid;
  refund boolean := p_action='refund';
  notice text;
  changed int;
begin
  if not arcane_safety.is_reviewer() then raise exception 'Review unavailable'; end if;
  if p_action is null or p_action not in ('refund','release') or p_note is null
    or length(btrim(p_note)) not between 10 and 1000 or p_note !~ '[^[:space:]]'
    then raise exception 'Decision required'; end if;
  select * into trade from public.orders where id=p_order and status='disputed'
    and escrow_status='held' and checkout_key is not null and payment_method='wallet'
    and currency='USD' and amount>0 and amount<'Infinity'::numeric and amount=round(amount,2)
    and buyer_id<>seller_id and auth.uid() not in (buyer_id,seller_id) for update;
  if not found or (select count(*) from arcane_safety.statements where order_id=p_order) is distinct from p_seen
    then raise exception 'Case changed'; end if;
  if not exists(select 1 from public.wallet_transactions t join public.wallets w on w.id=t.wallet_id
    where w.user_id=trade.buyer_id and t.reference=p_order::text and t.amount=-trade.amount
      and t.type='purchase' and t.status='completed')
    or exists(select 1 from public.wallet_transactions where reference=p_order::text and type in ('refund','sale'))
    then raise exception 'Funding review required'; end if;
  if not refund and (trade.proof_path is null or not exists(
    select 1 from storage.objects where bucket_id='order-proof' and name=trade.proof_path))
    then raise exception 'Proof required'; end if;
  update public.disputes set status='resolved',safety_outcome=p_action,safety_note=btrim(p_note),
    safety_reviewer=auth.uid(),safety_closed_at=now()
    where order_id=p_order and buyer_id=trade.buyer_id and seller_id=trade.seller_id and status='open';
  get diagnostics changed = row_count;
  if changed<>1 then raise exception 'Case changed'; end if;

  recipient := case when refund then trade.buyer_id else trade.seller_id end;
  update public.wallets set balance=balance+trade.amount,updated_at=now()
    where user_id=recipient and balance is not null returning id into destination;
  if not found then raise exception 'Funding review required'; end if;
  if refund then
    insert into public.wallet_transactions(wallet_id,amount,type,status,reference)
      values(destination,trade.amount,'refund','completed',p_order::text);
    insert into public.escrow_transactions(order_id,action,performed_by,details)
      values(p_order,'refunded',auth.uid(),'Dispute resolved for buyer');
    update public.orders set status='cancelled',escrow_status='refunded',updated_at=now(),
      dispute_outcome=p_action,dispute_summary=btrim(p_note),cancellation_reason='Dispute refund' where id=p_order;
    notice := 'Dispute resolved · Buyer refunded';
  else
    insert into public.wallet_transactions(wallet_id,amount,type,status,reference)
      values(destination,trade.amount,'sale','completed',p_order::text);
    insert into public.escrow_transactions(order_id,action,performed_by,details)
      values(p_order,'escrow_released',auth.uid(),'Dispute resolved for seller');
    insert into public.transactions(seller_id,amount,type,status,description)
      values(recipient,trade.amount,'sale','completed','Order #'||left(p_order::text,8));
    update public.profiles set completed_orders=coalesce(completed_orders,0)+1,total_sales=coalesce(total_sales,0)+1
      where id=recipient and banned is not true;
    if not found then raise exception 'Funding review required'; end if;
    update public.orders set status='completed',escrow_status='released',escrow_released_at=now(),
      dispute_outcome=p_action,dispute_summary=btrim(p_note),updated_at=now() where id=p_order;
    notice := 'Dispute resolved · Seller paid';
  end if;
  insert into public.notifications(user_id,title,message,type,link,read) values
    (trade.buyer_id,notice,'Order #'||left(p_order::text,8),'order','/dashboard/orders',false),
    (trade.seller_id,notice,'Order #'||left(p_order::text,8),'order','/seller-dashboard/orders',false);
  return true;
end $$;

revoke all on all tables in schema arcane_safety from public,anon,authenticated;
revoke all on all functions in schema arcane_safety from public,anon,authenticated;
revoke all on function public.report_safety_issue(text,text,text,text),public.my_safety_reports(),
  public.review_safety_report(uuid,text,text),public.wallet_dispute_details(uuid),
  public.add_dispute_statement(uuid,text),public.can_review_proof(text),
  public.safety_queue(text,int),public.resolve_wallet_dispute(uuid,text,text,int) from public,anon;
grant execute on function public.report_safety_issue(text,text,text,text),public.my_safety_reports(),
  public.review_safety_report(uuid,text,text),public.wallet_dispute_details(uuid),
  public.add_dispute_statement(uuid,text),public.can_review_proof(text),
  public.safety_queue(text,int),public.resolve_wallet_dispute(uuid,text,text,int) to authenticated;
commit;
